/**
 * Everyday European values that put the estimates in perspective, on the
 * Grafana dashboard and in the local HTML report. Not an estimation method.
 * Sources and caveats: README.md, "Putting the numbers in perspective".
 */

/** EU average refrigerator-freezer sold in 2020: 181 kWh/a (European Commission, Ecodesign and Energy Label). */
export const FRIDGE_KWH_PER_DAY = 181 / 365;
/** ADAC Ecotest average for the electric cars tested in 2023: 19.7 kWh/100 km. */
export const EV_KWH_PER_KM = 0.197;
/** SNCF Voyageurs InfoGES 2026, TGV INOUI including manufacturing and maintenance: 3.2 gCO2e per passenger-km. */
export const TGV_KG_PER_KM = 0.0032;
/** Same SNCF table: one passenger from Paris to Strasbourg (451 km) by TGV INOUI, 1.4 kgCO2e. */
export const PARIS_STRASBOURG_KG = 1.4;

export const FRIDGE_NOTE = `the electricity of the average refrigerator-freezer sold in the EU in 2020 (181 kWh/a, European Commission)`;
export const PARIS_STRASBOURG_NOTE = `one passenger from Paris to Strasbourg by TGV INOUI (451 km, SNCF Voyageurs InfoGES 2026, including manufacturing and maintenance)`;
export const EV_NOTE = `${EV_KWH_PER_KM * 100} kWh/100 km (ADAC Ecotest average, 2023)`;
export const TGV_NOTE = `${TGV_KG_PER_KM * 1000} gCO2e per passenger-km (SNCF Voyageurs, TGV INOUI, including manufacturing and maintenance). The TGV runs on French electricity at about 52 gCO2e/kWh, against 341 or 384 g/kWh in the estimates`;
