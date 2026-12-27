# Sample data

Everything here is invented. Tidegate, its product, its customers and all people do not exist.

- `accounts.json`, `causes.json`, `open_cases.json`, `general_articles.json`: the source texts.
- `generate.py`: builds the full set. The same input always gives the same records.
- `load.py`: writes the set to a Developer Edition org and checks the result.
- `salesforce/`: the custom fields and the two permission sets.

```sh
python3 -m unittest discover -s data/tests
(cd data/salesforce && sf project deploy start --target-org <alias>)
sf org assign permset --name Escalation_Data_Loader --target-org <alias>
python3 data/load.py --org <alias>
```
