"""Step 1 check: read one Case through the Salesforce API as the restricted user.

Needs SF_LOGIN_URL, SF_CLIENT_ID and SF_CLIENT_SECRET in the environment.
Usage: python3 scripts/read_case.py [case number]
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

API_VERSION = "v68.0"
TIMEOUT_SECONDS = 30
REQUIRED = ("SF_LOGIN_URL", "SF_CLIENT_ID", "SF_CLIENT_SECRET")


def request_json(request):
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        return json.load(response)


def get_token(login_url, client_id, client_secret):
    """Sign in with the OAuth client credentials flow."""
    body = urllib.parse.urlencode(
        {
            "grant_type": "client_credentials",
            "client_id": client_id,
            "client_secret": client_secret,
        }
    ).encode()
    return request_json(urllib.request.Request(f"{login_url}/services/oauth2/token", data=body))


def sign_in():
    return get_token(os.environ["SF_LOGIN_URL"].rstrip("/"), os.environ["SF_CLIENT_ID"], os.environ["SF_CLIENT_SECRET"])


def build_query(case_number=None):
    query = "SELECT CaseNumber, Subject, Status, Priority, IsEscalated, Account.Name FROM Case"
    if case_number is not None:
        if not case_number.isdigit():
            raise ValueError("The case number must contain digits only.")
        query += f" WHERE CaseNumber = '{case_number}'"
    return query + " ORDER BY CreatedDate DESC LIMIT 1"


def read_case(token, case_number=None):
    params = urllib.parse.urlencode({"q": build_query(case_number)})
    request = urllib.request.Request(
        f"{token['instance_url']}/services/data/{API_VERSION}/query?{params}",
        headers={"Authorization": f"Bearer {token['access_token']}"},
    )
    records = request_json(request)["records"]
    return records[0] if records else None


def sample_case_numbers(token, sample_ids):
    """Map the ids of the sample data to case numbers."""
    if not all(i.startswith("CASE-") and i[5:].isdigit() for i in sample_ids):
        raise ValueError("Not a sample id.")
    listed = ", ".join(f"'{i}'" for i in sample_ids)
    params = urllib.parse.urlencode(
        {"q": f"SELECT CaseNumber, Sample_Id__c FROM Case WHERE Sample_Id__c IN ({listed})"}
    )
    request = urllib.request.Request(
        f"{token['instance_url']}/services/data/{API_VERSION}/query?{params}",
        headers={"Authorization": f"Bearer {token['access_token']}"},
    )
    return {r["Sample_Id__c"]: r["CaseNumber"] for r in request_json(request)["records"]}


def main():
    missing = [name for name in REQUIRED if not os.environ.get(name)]
    if missing:
        sys.exit("Missing environment variables: " + ", ".join(missing))
    login_url, client_id, client_secret = (os.environ[name] for name in REQUIRED)
    try:
        token = get_token(login_url.rstrip("/"), client_id, client_secret)
        case = read_case(token, sys.argv[1] if len(sys.argv) > 1 else None)
    except ValueError as error:
        sys.exit(str(error))
    except urllib.error.HTTPError as error:
        # Salesforce explains the failure in the body; it does not echo the secret.
        sys.exit(f"Salesforce answered HTTP {error.code}: {error.read().decode(errors='replace')}")
    except urllib.error.URLError as error:
        sys.exit(f"Could not reach Salesforce: {error.reason}")
    if case is None:
        sys.exit("No Case found.")
    account = case.get("Account") or {}
    print(f"Case {case['CaseNumber']}: {case['Subject']}")
    print(f"Account: {account.get('Name')}")
    print(f"Status: {case['Status']} | Priority: {case['Priority']} | Escalated: {case['IsEscalated']}")


if __name__ == "__main__":
    main()
