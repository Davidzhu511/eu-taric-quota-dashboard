import unittest
from scripts.update_uk_cbam import parse


class UKRates(unittest.TestCase):
    first = """<h2>Current CBAM rates</h2><p>The Quarter 1 2027 (1 January to 31 March 2027) CBAM rate</p>
    <ul><li>Iron and&nbsp;steel — £10.33</li><li>Aluminium — £10.43</li></ul>"""

    def test_quarters(self):
        second = self.first.replace("1 2027 (1 January to 31 March 2027)", "2 2027").replace("10.33", "11.40")
        self.assertEqual(parse(self.first+second), {"2027Q1":10.33,"2027Q2":11.4})

    def test_reject(self):
        for html in [self.first.replace("Current","Illustrative"),self.first.replace("£","€"),
                     self.first+self.first.replace("10.33","22.00"),self.first.replace("Quarter","Example Quarter")]:
            with self.assertRaises(ValueError):
                parse(html)
