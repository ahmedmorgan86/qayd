# The general VAT rate, and where it comes from

The landing page prints «14% ضريبة القيمة المضافة» and the seed data uses 14% as the
general rate. Both were checked against the authority's own publication on 17 December 2026.

Source: Law 149 of 2026, amending the VAT Law 67 of 2016, published in the Official Gazette
issue 30 bis (A) on 28 July 2026.

https://portal.eta.gov.eg/sites/default/files/2026-08/law.no_.149.of_.2026.pdf

The amendment replaces the first paragraph of Article 3. In its own words: the general rate
is 13% for the 2016/2017 financial year and 14% from the 2017/2018 financial year, with 1%
of the tax earmarked for social justice programmes, and 5% on machinery, equipment and
medical devices used in production or in providing a service, excluding buses and passenger
cars.

So 14% is the general rate as amended, and the page's figure is current. The other rates in
that article are not general rates: 5% is an exception for production machinery and medical
devices, and the 1% is an earmark inside the 14%, not an addition to it.

What this does not cover: the payroll income tax table. Article 8 of Law 91 of 2005, as
amended by Law 30 of 2023, is the table payroll needs, and it has not been read from an
official copy yet. src/payroll.js keeps `PAYROLL_RATES.verified = false` and refuses to post
a run until it is, which is why the payroll card is marked on the landing page.
