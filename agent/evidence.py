"""Check that a quote really stands in the record that a claim cites."""

import re


def plain(text):
    text = str(text).replace("\\n", " ").replace('\\"', '"')
    return re.sub(r"[\s`*\"'“”‘’]+", " ", text).strip().lower()


def unbacked(claims, trace):
    results = [plain(call["result"]) for call in trace if not call.get("error")]
    bad = []
    for claim in claims:
        quote, source = plain(claim["quote"]), plain(claim["source"])
        if len(quote) < 8 or not source or not any(quote in result and source in result for result in results):
            bad.append(claim)
    return bad
