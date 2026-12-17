"""Preserve UK steel rates by import quarter, separately from EU certificates."""
import json
import re
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import requests
from bs4 import BeautifulSoup

URL = "https://www.gov.uk/guidance/rates-for-the-carbon-border-adjustment-mechanism-cbam"
PATH = Path(__file__).resolve().parents[1] / "cbam/data/history/uk_rates.json"


def parse(html):
    soup = BeautifulSoup(html, "html.parser")
    section = False
    key = None
    rates = {}
    for node in soup.select("h2,h3,p,li,tr"):
        line = " ".join(node.stripped_strings)
        line = " ".join(line.split())
        if node.name == "h2":
            section = bool(re.search(r"^(Current|Upcoming|Future|Next|Previous) CBAM.*rates", line, re.I))
            key = None
        if not section:
            continue
        if re.search(r"illustrative|example|exchange rate|indicative|forecast", line, re.I):
            key = None
            continue
        match = re.search(r"\bQ(?:uarter)?\s*([1-4])\s+(20\d\d)\b", line, re.I)
        if match:
            key = match[2] + "Q" + match[1]
        if key and re.match(r"^Iron and steel\b", line, re.I):
            amount = re.fullmatch(r"Iron and steel\s*[-–—:]?\s*£\s*(\d+\.\d{2})", line, re.I)
            if not amount or key < "2027Q1":
                raise ValueError("unexpected steel row")
            value = float(amount[1])
            if rates.setdefault(key, value) != value:
                raise ValueError("conflicting rates")
            key = None
    if not rates:
        raise ValueError("missing official steel rate")
    return rates


def refresh():
    data = json.loads(PATH.read_text())
    today = datetime.now(ZoneInfo("Europe/London")).date()
    current = f"{today.year}Q{(today.month-1)//3+1}"
    data["attempted"] = today.isoformat()
    try:
        response = requests.get(URL, timeout=20)
        response.raise_for_status()
        found = parse(response.content.decode("utf-8"))
        for key, rate in sorted(found.items()):
            if data["rates"].get(key) != rate:
                data["revisions"].append(dict(quarter=key, observed=today.isoformat(), rate=rate))
                data["rates"][key] = rate
        data.update(verified=today.isoformat(), status="ok" if max(current,"2027Q1") in found else "check_quarter")
    except (requests.RequestException, ValueError) as error:
        data["status"] = "check_source"
        print("::warning::HMRC refresh failed", type(error).__name__)
    PATH.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n")
