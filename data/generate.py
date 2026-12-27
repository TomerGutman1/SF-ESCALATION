"""Build the invented sample data. The same input always gives the same records."""

import json
import random
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
SEED = 20261227
# "Today" in the sample world. All dates are relative to it.
ANCHOR = datetime(2026, 12, 27, 9, 0, tzinfo=timezone.utc)
SOLVED_COUNT = 110
RESPONSE_HOURS = {"Platinum": 4, "Gold": 8, "Silver": 24, "Bronze": 48}
CLOCK_CHANGE = datetime(2026, 10, 25, 3, 0, tzinfo=timezone.utc)
# Open cases with a ticket already linked by support.
LINKED_ISSUES = {"Consignments from one night in October are missing": "TG-398"}


def read(name):
    return json.loads((HERE / name).read_text(encoding="utf-8"))


def iso(moment):
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def fill(text, account, number):
    return (
        text.replace("{system}", account["system"])
        .replace("{host}", account["host"])
        .replace("{n}", str(number))
    )


def capitalised(text):
    return text[0].upper() + text[1:]


def solved_cases(accounts, causes, rng):
    """Every cause appears at least four times, each time at another customer."""
    plan = [(cause, turn) for turn in range(5) for cause in causes][:SOLVED_COUNT]
    order = {cause["key"]: rng.sample(accounts, 5) for cause in causes}
    cases = []
    for index, (cause, turn) in enumerate(plan, start=1):
        account = order[cause["key"]][turn]
        first_day = ANCHOR - timedelta(days=330)
        if cause["key"] == "dst-cursor":
            first_day = CLOCK_CHANGE
        latest = ANCHOR - timedelta(days=12)
        minutes = int((latest - first_day).total_seconds() // 60)
        reported = first_day + timedelta(minutes=rng.randrange(minutes))
        number = rng.randrange(310, 900)
        symptom = fill(cause["symptoms"][turn % 2], account, number)
        cases.append(
            {
                "id": f"CASE-{index:03d}",
                "account": account["key"],
                "contact": rng.choice(account["contacts"]),
                "subject": cause["subjects"][(turn // 2 + turn) % 2],
                "description": capitalised(symptom),
                "status": "Closed",
                "priority": rng.choice(["High", "Medium", "Medium", "Low"]),
                "origin": rng.choice(["Email", "Web", "Phone"]),
                "escalated": False,
                "reported_at": iso(reported),
                "escalated_at": None,
                "response_due": None,
                "area": cause["area"],
                "engineering": cause.get("engineering"),
                "resolution": f"Cause: {cause['title']}. Fix: {fill(cause['fix'], account, number)}",
                "comments": [
                    "Support: " + fill(cause["evidence"], account, number),
                    "Customer: " + rng.choice(
                        [
                            "That was it. It works again, thank you.",
                            "We made the change and everything runs since then.",
                            "Confirmed. Please close the case.",
                        ]
                    ),
                ],
            }
        )
    return cases


def open_cases(accounts, rng):
    by_key = {account["key"]: account for account in accounts}
    cases = []
    for source in read("open_cases.json"):
        account = by_key[source["account"]]
        escalated = ANCHOR - timedelta(minutes=rng.randrange(20, 600))
        reported = escalated - timedelta(hours=rng.randrange(6, 96))
        due = escalated + timedelta(hours=RESPONSE_HOURS[account["sla"]])
        cases.append(
            {
                "id": source["id"],
                "account": account["key"],
                "contact": account["contacts"][0],
                "subject": source["subject"],
                "description": source["description"],
                "status": "Escalated",
                "priority": source["priority"],
                "origin": "Email",
                "escalated": True,
                "reported_at": iso(reported),
                "escalated_at": iso(escalated),
                "response_due": iso(due),
                "area": None,
                "engineering": LINKED_ISSUES.get(source["subject"]),
                "resolution": None,
                "comments": source["comments"],
            }
        )
    return cases


def articles(causes):
    """One article for each cause and a few general ones. They are loaded into pgvector."""
    result = []
    for number, cause in enumerate(causes, start=1):
        body = (
            f"Symptoms: {capitalised(cause['symptoms'][0])} {capitalised(cause['symptoms'][1])}\n"
            f"How to confirm: {cause['evidence']}\nFix: {cause['fix']}"
        )
        for mark, words in (
            ("{system}", "the connected system"),
            ("{host}", "the customer host"),
            ("{n} MB", "more than 1,000 MB"),
            ("1.{n} million", "more than 500,000"),
            ("takes {n} seconds", "takes more than 300 seconds"),
            ("{n} seconds", "some seconds"),
        ):
            body = body.replace(mark, words)
        result.append({"id": f"KB-{number:03d}", "area": cause["area"], "title": cause["title"], "body": body})
    for number, article in enumerate(read("general_articles.json"), start=len(causes) + 1):
        result.append(
            {"id": f"KB-{number:03d}", "area": article["area"], "title": article["title"], "body": article["body"]}
        )
    return result


def contract_start(account):
    """Contracts run for 12 months and end the day before the renewal date."""
    renewal = date.fromisoformat(account["renewal"])
    return renewal.replace(year=renewal.year - 1).isoformat()


def build():
    rng = random.Random(SEED)
    accounts, causes = read("accounts.json"), read("causes.json")
    return {
        "accounts": accounts,
        "cases": solved_cases(accounts, causes, rng) + open_cases(accounts, rng),
        "articles": articles(causes),
    }


def search_documents(data):
    """Texts for the search index: solved cases and articles. Open cases are left out."""
    hosts = {account["key"]: account["host"] for account in data["accounts"]}
    documents = [
        {
            "id": case["id"],
            "kind": "case",
            "title": case["subject"],
            "area": case["area"],
            # Host names tell which customer it was, so they stay out of the index.
            "body": "\n".join([case["description"], case["comments"][0], case["resolution"]]).replace(
                hosts[case["account"]], "the customer host"
            ),
        }
        for case in data["cases"]
        if case["resolution"]
    ]
    return documents + [{**article, "kind": "article"} for article in data["articles"]]


if __name__ == "__main__":
    sample = build()
    text = json.dumps(search_documents(sample), indent=1, ensure_ascii=False)
    (HERE / "search_documents.json").write_text(text + "\n", encoding="utf-8")
    # One page for each article, so that evidence can link to it.
    (HERE / "articles").mkdir(exist_ok=True)
    for article in sample["articles"]:
        page = f"# {article['title']}\n\n{article['id']} · {article['area']}\n\n" + article["body"].replace("\n", "\n\n")
        (HERE / "articles" / f"{article['id']}.md").write_text(page + "\n", encoding="utf-8")
