"""Load the invented sample data into the Salesforce Developer Edition org.

This is a setup script for a person. The agent never runs it.
It uses the org login of the Salesforce CLI and can run again without duplicates.

Usage: python3 data/load.py --org <alias> [--check]
"""

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import generate

ORG_TYPE = "Developer Edition"
MAX_STORAGE_MB = 5
API_VERSION = "v68.0"


def sf(org, *args):
    result = subprocess.run(["sf", *args, "--target-org", org, "--json"], capture_output=True, text=True)
    try:
        answer = json.loads(result.stdout)
    except json.JSONDecodeError:
        sys.exit(f"The Salesforce CLI gave no answer for `sf {' '.join(args[:3])}`: {result.stderr[:500]}")
    if answer.get("status"):
        sys.exit(f"`sf {' '.join(args[:3])}` failed: {answer.get('message')} {json.dumps(answer.get('data'))[:800]}")
    return answer["result"]


def query(org, soql):
    return sf(org, "data", "query", "--query", soql)["records"]


def rest(org, method, path, body, folder):
    """Send one REST request through the CLI, so that no token passes through this script."""
    file = Path(folder) / "body.json"
    file.write_text(json.dumps(body), encoding="utf-8")
    result = subprocess.run(
        ["sf", "api", "request", "rest", f"/services/data/{API_VERSION}/{path}", "--method", method,
         "--body", f"@{file}", "--target-org", org],
        capture_output=True, text=True,
    )
    try:
        return json.loads(result.stdout)
    except json.JSONDecodeError:
        sys.exit(f"{method} {path} failed: {(result.stdout + result.stderr)[:800]}")


def save(org, method, path, sobject, rows, folder):
    """Write rows in groups of 200, the most that one request takes."""
    for start in range(0, len(rows), 200):
        records = [{"attributes": {"type": sobject}, **row} for row in rows[start:start + 200]]
        answer = rest(org, method, path, {"allOrNone": True, "records": records}, folder)
        failed = [r for r in answer if not (isinstance(r, dict) and r.get("success"))]
        if failed:
            sys.exit(f"{sobject} was not saved: {json.dumps(failed[:3])[:800]}")
    print(f"saved {sobject}: {len(rows)}")


def upsert(org, sobject, rows, folder):
    save(org, "PATCH", f"composite/sobjects/{sobject}/Sample_Id__c", sobject, rows, folder)


def contact_id(account_key, name):
    return f"{account_key}-{name.split()[0].lower()}"


def rows_for(data):
    accounts, contacts, contracts, opportunities, cases = [], [], [], [], []
    for a in data["accounts"]:
        key = a["key"]
        accounts.append({
            "Sample_Id__c": key, "Name": a["name"], "Industry": a["industry"], "SLA__c": a["sla"],
            "NumberOfEmployees": a["employees"], "Type": "Customer - Direct",
            "Description": f"Invented sample customer. Uses Tidegate with {a['system']}.",
        })
        for name in a["contacts"]:
            first, last = name.split()
            contacts.append({
                "Sample_Id__c": contact_id(key, name), "FirstName": first, "LastName": last,
                "Email": f"{first}.{last}@{key}.example".lower(), "Account": {"Sample_Id__c": key},
            })
        contracts.append({
            "Sample_Id__c": f"{key}-contract", "Account": {"Sample_Id__c": key}, "Status": "Draft",
            "StartDate": generate.contract_start(a), "ContractTerm": 12,
            "Description": f"Tidegate subscription, {a['sla']} support, {a['arr']} USD a year.",
        })
        opportunities.append({
            "Sample_Id__c": f"{key}-renewal", "Account": {"Sample_Id__c": key}, "Name": f"{a['name']} renewal 2027",
            "StageName": a["stage"], "CloseDate": a["renewal"], "Amount": a["arr"],
            "Type": "Existing Customer - Upgrade",
        })
    for c in data["cases"]:
        cases.append({
            "Sample_Id__c": c["id"], "Account": {"Sample_Id__c": c["account"]},
            "Contact": {"Sample_Id__c": contact_id(c["account"], c["contact"])},
            "Subject": c["subject"], "Description": c["description"], "Status": c["status"],
            "Priority": c["priority"], "Origin": c["origin"], "IsEscalated": c["escalated"],
            "Reported_At__c": c["reported_at"], "Escalated_At__c": c["escalated_at"],
            "Response_Due__c": c["response_due"], "Product_Area__c": c["area"],
            "Resolution__c": c["resolution"], "EngineeringReqNumber__c": c["engineering"],
        })
    return {"Account": accounts, "Contact": contacts, "Contract": contracts, "Opportunity": opportunities, "Case": cases}


def load(org, data, folder):
    rows = rows_for(data)
    # A contract that is already active cannot go back to Draft.
    existing = {r["Sample_Id__c"] for r in query(org, "SELECT Sample_Id__c FROM Contract WHERE Sample_Id__c != null")}
    rows["Contract"] = [r for r in rows["Contract"] if r["Sample_Id__c"] not in existing]
    for sobject, records in rows.items():
        if records:
            upsert(org, sobject, records, folder)
    drafts = query(org, "SELECT Sample_Id__c FROM Contract WHERE Sample_Id__c != null AND Status = 'Draft'")
    if drafts:
        upsert(org, "Contract", [{"Sample_Id__c": r["Sample_Id__c"], "Status": "Activated"} for r in drafts], folder)

    # Comments have no key of their own, so replace the comments of the sample cases.
    old = query(org, "SELECT Id FROM CaseComment WHERE Parent.Sample_Id__c != null")
    if old:
        for start in range(0, len(old), 200):
            ids = ",".join(r["Id"] for r in old[start:start + 200])
            rest(org, "DELETE", f"composite/sobjects?allOrNone=true&ids={ids}", {}, folder)
    ids = {r["Sample_Id__c"]: r["Id"] for r in query(org, "SELECT Id, Sample_Id__c FROM Case WHERE Sample_Id__c != null")}
    comments = [
        {"ParentId": ids[c["id"]], "CommentBody": text, "IsPublished": True}
        for c in data["cases"] for text in c["comments"]
    ]
    save(org, "POST", "composite/sobjects", "CaseComment", comments, folder)


def check(org, data):
    """The step 2 check: counts, storage and one account with a full story."""
    failures = []

    def expect(name, actual, wanted):
        print(f"{'ok  ' if actual == wanted else 'FAIL'} {name}: {actual} (expected {wanted})")
        if actual != wanted:
            failures.append(name)

    for sobject, rows in rows_for(data).items():
        found = query(org, f"SELECT COUNT(Id) n FROM {sobject} WHERE Sample_Id__c != null")[0]["n"]
        expect(sobject, found, len(rows))
    comments = query(org, "SELECT COUNT(Id) n FROM CaseComment WHERE Parent.Sample_Id__c != null")[0]["n"]
    expect("CaseComment", comments, sum(len(c["comments"]) for c in data["cases"]))
    active = query(org, "SELECT COUNT(Id) n FROM Contract WHERE Sample_Id__c != null AND Status = 'Activated'")[0]["n"]
    expect("Activated contracts", active, len(data["accounts"]))

    limits = {r["name"]: r for r in sf(org, "org", "list", "limits")}["DataStorageMB"]
    reported = limits["max"] - limits["remaining"]
    # Salesforce refreshes its own number late, so also count about 2 KB for each record.
    total = sum(len(rows) for rows in rows_for(data).values()) + comments
    estimate = total * 2 / 1024
    print(f"Storage: {reported} MB reported, {estimate:.1f} MB estimated for {total} records, limit {MAX_STORAGE_MB} MB")
    if max(reported, estimate) >= MAX_STORAGE_MB:
        failures.append("storage")
    if failures:
        sys.exit("Check failed: " + ", ".join(failures))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--org", required=True)
    parser.add_argument("--check", action="store_true", help="only compare the org with the expected data")
    args = parser.parse_args()
    org_type = query(args.org, "SELECT OrganizationType FROM Organization")[0]["OrganizationType"]
    if org_type != ORG_TYPE:
        sys.exit(f"Refusing to load invented data into a {org_type} org.")
    data = generate.build()
    if not args.check:
        with tempfile.TemporaryDirectory() as folder:
            load(args.org, data, folder)
    check(args.org, data)


if __name__ == "__main__":
    main()
