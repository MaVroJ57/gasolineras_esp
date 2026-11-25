/* ==========================================================
   Gasolineras España — app.js
   Fuente precios: API REST pública del MITECO.
   Cartografía: IGN España (CC BY 4.0, apta para uso comercial).
   Distancias reales por carretera y rutas: OSRM (route + table).
   Selector de coche con consumos homologados WLTP + PWA.
   ========================================================== */
(() => {
  'use strict';

  // ---------------------------------------------------------------- Config
  const API_URL = 'https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/';
  const OSRM_ROUTE_URL = 'https://router.project-osrm.org/route/v1/driving/';
  const OSRM_TABLE_URL = 'https://router.project-osrm.org/table/v1/driving/';
  const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search?format=json&countrycodes=es&limit=1&q=';
  const DB_NAME = 'gasolineras-espana';
  const DB_VERSION = 1;
  const STORE = 'datasets';
  const CACHE_KEY = 'latest';
  const PREFS_KEY = 'gasolineras-espana:prefs';
  const SPAIN_CENTER = [40.4168, -3.7038];
  const SPAIN_ZOOM = 6;
  const LABEL_ZOOM = 13;
  const FETCH_TIMEOUT_MS = 90000;
  const APPROX_SIZE = 12.3e6;
  const ROAD_FACTOR = 1.25;       // solo fallback si OSRM no responde
  const WEAR_EUR_KM = 0.08;       // desgaste orientativo (€/km)

  const FUELS = [
    { id: 'g95', key: 'Precio Gasolina 95 E5', label: 'Gasolina 95', sub: 'E5', unit: '€/l' },
    { id: 'g98', key: 'Precio Gasolina 98 E5', label: 'Gasolina 98', sub: 'E5', unit: '€/l' },
    { id: 'goa', key: 'Precio Gasoleo A', label: 'Diésel', sub: 'Gasóleo A', unit: '€/l' },
    { id: 'gop', key: 'Precio Gasoleo Premium', label: 'Diésel Premium', sub: 'Gasóleo Premium', unit: '€/l' },
    { id: 'glp', key: 'Precio Gases licuados del petróleo', label: 'GLP', sub: 'Autogás', unit: '€/l' },
    { id: 'gnc', key: 'Precio Gas Natural Comprimido', label: 'GNC', sub: 'Gas natural', unit: '€/kg' },
  ];

  // Catálogo amplio (~230 modelos muy vendidos e históricos en España)
  // Formato: [id, marca, modelo, motor, tipo, consumo_WLTP_L100, deposito_L]
  const CAR_MODELS = [
    // Perfiles genéricos rápidos
    ['gen-util-g', 'Genérico', 'Utilitario gasolina', 'Segmento B', 'Genérico', 5.3, 42],
    ['gen-util-d', 'Genérico', 'Utilitario diésel', 'Segmento B', 'Genérico', 4.2, 42],
    ['gen-comp-g', 'Genérico', 'Compacto gasolina', 'Segmento C', 'Genérico', 5.8, 50],
    ['gen-comp-d', 'Genérico', 'Compacto diésel', 'Segmento C', 'Genérico', 4.6, 50],
    ['gen-berl-d', 'Genérico', 'Berlina / familiar diésel', 'Segmento D', 'Genérico', 5.0, 60],
    ['gen-hev', 'Genérico', 'Coche híbrido (HEV)', 'Autorrecargable', 'Genérico', 4.7, 43],
    ['gen-glp', 'Genérico', 'Coche GLP (autogás)', 'Bifuel GLP', 'Genérico', 7.4, 42],
    ['gen-suv-g', 'Genérico', 'SUV gasolina', 'SUV medio', 'Genérico', 6.8, 55],
    ['gen-suv-d', 'Genérico', 'SUV diésel', 'SUV medio', 'Genérico', 5.5, 55],
    ['gen-van', 'Genérico', 'Furgoneta / monovolumen', 'Diésel', 'Genérico', 6.5, 60],
    ['gen-moto', 'Genérico', 'Scooter / moto 125–300 cc', 'Gasolina', 'Genérico', 2.8, 10],
    // Alfa Romeo
    ['alfa-giulietta-d', 'Alfa Romeo', 'Giulietta', '1.6 JTDm 120 CV', 'Diésel', 4.6, 60],
    ['alfa-giulia-d', 'Alfa Romeo', 'Giulia', '2.2 Diesel 160 CV', 'Diésel', 5.0, 52],
    ['alfa-tonale-hev', 'Alfa Romeo', 'Tonale', '1.5 Hybrid 130/160 CV', 'Híbrido', 5.9, 55],
    ['alfa-stelvio-d', 'Alfa Romeo', 'Stelvio', '2.2 Diesel 160/210 CV', 'Diésel', 6.0, 58],
    ['alfa-junior-hev', 'Alfa Romeo', 'Junior Ibrida', '1.2 Hybrid 136 CV', 'Híbrido', 4.9, 44],
    // Audi
    ['audi-a1', 'Audi', 'A1 Sportback', '25 / 30 TFSI 95–116 CV', 'Gasolina', 5.5, 40],
    ['audi-a3-tfsi', 'Audi', 'A3', '30 / 35 TFSI 116–150 CV', 'Gasolina', 5.6, 50],
    ['audi-a3-tdi', 'Audi', 'A3', '30 / 35 TDI 116–150 CV', 'Diésel', 4.5, 50],
    ['audi-a4-tdi', 'Audi', 'A4', '35 / 40 TDI 163–204 CV', 'Diésel', 4.9, 54],
    ['audi-a4-tfsi', 'Audi', 'A4', '35 TFSI 150 CV', 'Gasolina', 6.3, 54],
    ['audi-a5-tdi', 'Audi', 'A5', '35 / 40 TDI', 'Diésel', 5.1, 54],
    ['audi-a6-tdi', 'Audi', 'A6', '40 TDI 204 CV', 'Diésel', 5.6, 63],
    ['audi-q2-tfsi', 'Audi', 'Q2', '30 / 35 TFSI', 'Gasolina', 5.9, 50],
    ['audi-q2-tdi', 'Audi', 'Q2', '30 / 35 TDI', 'Diésel', 4.8, 50],
    ['audi-q3-tfsi', 'Audi', 'Q3', '35 TFSI 150 CV', 'Gasolina', 6.6, 58],
    ['audi-q3-tdi', 'Audi', 'Q3', '35 TDI 150 CV', 'Diésel', 5.4, 58],
    ['audi-q5-tdi', 'Audi', 'Q5', '35 / 40 TDI quattro', 'Diésel', 6.2, 65],
    // BMW
    ['bmw-118i', 'BMW', 'Serie 1', '118i / 120 136–170 CV', 'Gasolina', 5.9, 49],
    ['bmw-118d', 'BMW', 'Serie 1', '116d / 118d / 120d', 'Diésel', 4.7, 49],
    ['bmw-218d-at', 'BMW', 'Serie 2 Active Tourer', '218d 150 CV', 'Diésel', 4.8, 45],
    ['bmw-320d', 'BMW', 'Serie 3', '318d / 320d 150–190 CV', 'Diésel', 4.9, 59],
    ['bmw-320i', 'BMW', 'Serie 3', '318i / 320i 156–184 CV', 'Gasolina', 6.6, 59],
    ['bmw-420d', 'BMW', 'Serie 4', '420d 190 CV', 'Diésel', 4.9, 59],
    ['bmw-520d', 'BMW', 'Serie 5', '520d 197 CV', 'Diésel', 5.2, 60],
    ['bmw-x1-s18i', 'BMW', 'X1', 'sDrive18i / sDrive20i', 'Gasolina', 6.4, 45],
    ['bmw-x1-d', 'BMW', 'X1', 'sDrive18d / xDrive20d', 'Diésel', 5.0, 45],
    ['bmw-x2-d', 'BMW', 'X2', 'sDrive18d 150 CV', 'Diésel', 5.1, 45],
    ['bmw-x3-d', 'BMW', 'X3', 'xDrive20d 190/197 CV', 'Diésel', 6.0, 65],
    // BYD
    ['byd-sealu-dmi', 'BYD', 'Seal U DM-i', 'Híbrido enchufable (sin carga)', 'Híbrido', 6.0, 60],
    // Citroën
    ['citroen-c1', 'Citroën', 'C1', '1.0 VTi 72 CV', 'Gasolina', 4.8, 35],
    ['citroen-c3', 'Citroën', 'C3', '1.2 PureTech / Turbo 83–100 CV', 'Gasolina', 5.5, 45],
    ['citroen-c3-hdi', 'Citroën', 'C3', '1.5 BlueHDi 100 CV', 'Diésel', 4.3, 42],
    ['citroen-c3-aircross-g', 'Citroën', 'C3 Aircross', '1.2 PureTech 100/110 CV', 'Gasolina', 5.9, 45],
    ['citroen-c3-aircross-d', 'Citroën', 'C3 Aircross', '1.5 BlueHDi 110 CV', 'Diésel', 4.7, 45],
    ['citroen-c4-g', 'Citroën', 'C4 / C4 X', '1.2 PureTech 100/130 CV', 'Gasolina', 5.5, 50],
    ['citroen-c4-hev', 'Citroën', 'C4 Hybrid', 'Hybrid 136 CV', 'Híbrido', 4.8, 50],
    ['citroen-c4-d', 'Citroën', 'C4', '1.5 / 1.6 BlueHDi 110–130 CV', 'Diésel', 4.5, 50],
    ['citroen-c4-picasso', 'Citroën', 'C4 SpaceTourer / Picasso', '1.5 / 1.6 BlueHDi', 'Diésel', 4.9, 55],
    ['citroen-c5-aircross-g', 'Citroën', 'C5 Aircross', '1.2 PureTech / Hybrid 136', 'Gasolina', 6.0, 53],
    ['citroen-c5-aircross-d', 'Citroën', 'C5 Aircross', '1.5 BlueHDi 130 CV', 'Diésel', 5.2, 53],
    ['citroen-berlingo', 'Citroën', 'Berlingo', '1.5 BlueHDi 100/130 CV', 'Diésel', 5.5, 50],
    ['citroen-xsara-d', 'Citroën', 'Xsara / Xsara Picasso', '1.6 / 2.0 HDi', 'Diésel', 5.3, 55],
    // Cupra
    ['cupra-leon-tsi', 'Cupra', 'León', '1.5 eTSI 150 CV', 'Gasolina', 5.8, 45],
    ['cupra-formentor', 'Cupra', 'Formentor', '1.5 TSI / eTSI 150 CV', 'Gasolina', 6.4, 50],
    ['cupra-formentor-tdi', 'Cupra', 'Formentor', '2.0 TDI 150 CV', 'Diésel', 5.0, 50],
    ['cupra-ateca', 'Cupra', 'Ateca', '1.5 TSI 150 CV', 'Gasolina', 6.7, 50],
    ['cupra-terramar', 'Cupra', 'Terramar', '1.5 eTSI 150 CV', 'Gasolina', 6.3, 55],
    // Dacia
    ['dacia-sandero-tce', 'Dacia', 'Sandero / Stepway', '1.0 TCe 90 CV', 'Gasolina', 5.3, 50],
    ['dacia-sandero-glp', 'Dacia', 'Sandero ECO-G', '1.0 ECO-G 100 CV (GLP)', 'GLP', 7.0, 40],
    ['dacia-sandero-dci', 'Dacia', 'Sandero (anterior)', '1.5 dCi 75/90 CV', 'Diésel', 4.3, 50],
    ['dacia-logan-glp', 'Dacia', 'Logan ECO-G', '1.0 ECO-G 100 CV (GLP)', 'GLP', 6.9, 40],
    ['dacia-duster-tce', 'Dacia', 'Duster', '1.2 / 1.3 TCe 130 CV', 'Gasolina', 5.9, 50],
    ['dacia-duster-glp', 'Dacia', 'Duster ECO-G', '1.0 ECO-G 100 CV (GLP)', 'GLP', 7.8, 50],
    ['dacia-duster-dci', 'Dacia', 'Duster', '1.5 Blue dCi 115 CV', 'Diésel', 4.8, 50],
    ['dacia-duster-hev', 'Dacia', 'Duster Hybrid', 'Hybrid 140 CV', 'Híbrido', 5.0, 50],
    ['dacia-jogger-glp', 'Dacia', 'Jogger ECO-G', '1.0 ECO-G 100 CV (GLP)', 'GLP', 7.7, 40],
    ['dacia-jogger-hev', 'Dacia', 'Jogger Hybrid', 'Hybrid 140 CV', 'Híbrido', 4.8, 50],
    ['dacia-bigster-hev', 'Dacia', 'Bigster Hybrid', 'Hybrid 155 CV', 'Híbrido', 4.8, 50],
    // DS
    ['ds-3-g', 'DS', 'DS 3', '1.2 PureTech / Hybrid 136', 'Gasolina', 5.5, 44],
    ['ds-4-d', 'DS', 'DS 4', '1.5 BlueHDi 130 CV', 'Diésel', 4.8, 52],
    ['ds-7-d', 'DS', 'DS 7', '1.5 BlueHDi 130 CV', 'Diésel', 5.5, 55],
    // Fiat
    ['fiat-500', 'Fiat', '500 Hybrid', '1.0 70 CV Mild Hybrid', 'Gasolina', 4.6, 35],
    ['fiat-500x-g', 'Fiat', '500X', '1.0 / 1.5 Hybrid', 'Gasolina', 5.9, 48],
    ['fiat-500x-d', 'Fiat', '500X', '1.3 / 1.6 MultiJet', 'Diésel', 4.8, 48],
    ['fiat-600-hev', 'Fiat', '600 Hybrid', '1.2 Hybrid 100/136 CV', 'Híbrido', 4.9, 44],
    ['fiat-panda', 'Fiat', 'Panda / Pandina', '1.0 70 CV Mild Hybrid', 'Gasolina', 5.0, 38],
    ['fiat-tipo-g', 'Fiat', 'Tipo', '1.0 / 1.5 Hybrid', 'Gasolina', 5.4, 50],
    ['fiat-tipo-d', 'Fiat', 'Tipo', '1.6 MultiJet 130 CV', 'Diésel', 4.6, 50],
    ['fiat-punto', 'Fiat', 'Punto', '1.2 / 1.4 gasolina', 'Gasolina', 5.7, 45],
    // Ford
    ['ford-fiesta', 'Ford', 'Fiesta', '1.0 EcoBoost 95/125 CV', 'Gasolina', 5.2, 42],
    ['ford-fiesta-tdci', 'Ford', 'Fiesta', '1.5 TDCi 85 CV', 'Diésel', 4.2, 42],
    ['ford-focus', 'Ford', 'Focus', '1.0 EcoBoost mHEV 125/155 CV', 'Gasolina', 5.5, 52],
    ['ford-focus-d', 'Ford', 'Focus', '1.5 EcoBlue / TDCi 115–120 CV', 'Diésel', 4.6, 47],
    ['ford-puma', 'Ford', 'Puma', '1.0 EcoBoost mHEV 125/155 CV', 'Gasolina', 5.4, 42],
    ['ford-kuga-g', 'Ford', 'Kuga', '1.5 EcoBoost 150 CV', 'Gasolina', 6.5, 54],
    ['ford-kuga-hev', 'Ford', 'Kuga Hybrid', '2.5 FHEV 180/190 CV', 'Híbrido', 5.4, 54],
    ['ford-kuga-d', 'Ford', 'Kuga', '1.5 / 2.0 EcoBlue', 'Diésel', 5.1, 54],
    ['ford-mondeo-d', 'Ford', 'Mondeo', '2.0 TDCi / EcoBlue 150 CV', 'Diésel', 5.1, 62],
    ['ford-cmax-d', 'Ford', 'C-MAX / S-MAX', '1.5 / 2.0 TDCi', 'Diésel', 5.2, 55],
    ['ford-tourneo', 'Ford', 'Tourneo / Transit Connect', '1.5 / 2.0 EcoBlue', 'Diésel', 5.4, 50],
    ['ford-transit-custom', 'Ford', 'Transit Custom', '2.0 EcoBlue 136 CV', 'Diésel', 7.3, 70],
    // Honda
    ['honda-jazz-hev', 'Honda', 'Jazz e:HEV', '1.5 i-MMD Hybrid', 'Híbrido', 4.5, 40],
    ['honda-civic-hev', 'Honda', 'Civic e:HEV', '2.0 i-MMD 184 CV', 'Híbrido', 4.7, 40],
    ['honda-civic-g', 'Honda', 'Civic (anterior)', '1.0 / 1.5 VTEC Turbo', 'Gasolina', 5.8, 46],
    ['honda-hrv-hev', 'Honda', 'HR-V e:HEV', '1.5 i-MMD 131 CV', 'Híbrido', 5.4, 40],
    ['honda-zrv-hev', 'Honda', 'ZR-V e:HEV', '2.0 i-MMD 184 CV', 'Híbrido', 5.7, 57],
    ['honda-crv-hev', 'Honda', 'CR-V e:HEV', '2.0 i-MMD 184 CV', 'Híbrido', 6.0, 57],
    // Hyundai
    ['hyundai-i10', 'Hyundai', 'i10', '1.0 / 1.2 MPi', 'Gasolina', 5.0, 36],
    ['hyundai-i20', 'Hyundai', 'i20', '1.2 MPi / 1.0 T-GDi', 'Gasolina', 5.3, 40],
    ['hyundai-bayon', 'Hyundai', 'Bayon', '1.2 MPi / 1.0 T-GDi 48V', 'Gasolina', 5.5, 40],
    ['hyundai-i30', 'Hyundai', 'i30', '1.0 / 1.5 T-GDi 48V', 'Gasolina', 5.6, 50],
    ['hyundai-i30-d', 'Hyundai', 'i30', '1.6 CRDi 115/136 CV', 'Diésel', 4.6, 50],
    ['hyundai-kona-g', 'Hyundai', 'Kona', '1.0 T-GDi 100/120 CV', 'Gasolina', 5.9, 47],
    ['hyundai-kona-hev', 'Hyundai', 'Kona Hybrid', '1.6 GDi HEV 129/141 CV', 'Híbrido', 4.6, 38],
    ['hyundai-tucson-tgdi', 'Hyundai', 'Tucson', '1.6 T-GDi 150/160 CV', 'Gasolina', 6.8, 54],
    ['hyundai-tucson-hev', 'Hyundai', 'Tucson Hybrid', '1.6 T-GDi HEV 215/230 CV', 'Híbrido', 5.6, 52],
    ['hyundai-tucson-crdi', 'Hyundai', 'Tucson', '1.6 CRDi 115/136 CV', 'Diésel', 5.2, 54],
    ['hyundai-santafe-hev', 'Hyundai', 'Santa Fe Hybrid', '1.6 T-GDi HEV', 'Híbrido', 6.5, 67],
    // Jaecoo / Omoda
    ['jaecoo-7-g', 'Jaecoo', '7', '1.6 TGDI 145 CV', 'Gasolina', 7.5, 51],
    ['omoda-5-g', 'Omoda', '5', '1.6 TGDI 145/185 CV', 'Gasolina', 7.0, 51],
    // Jeep
    ['jeep-avenger-g', 'Jeep', 'Avenger', '1.2 Turbo / e-Hybrid 100 CV', 'Gasolina', 5.2, 44],
    ['jeep-renegade-g', 'Jeep', 'Renegade', '1.0 / 1.5 e-Hybrid', 'Gasolina', 6.0, 48],
    ['jeep-renegade-d', 'Jeep', 'Renegade', '1.6 MultiJet 120/130 CV', 'Diésel', 5.1, 48],
    ['jeep-compass-hev', 'Jeep', 'Compass e-Hybrid', '1.5 e-Hybrid 130 CV', 'Híbrido', 5.8, 55],
    // Kia
    ['kia-picanto', 'Kia', 'Picanto', '1.0 / 1.2 DPi', 'Gasolina', 5.1, 35],
    ['kia-rio', 'Kia', 'Rio', '1.2 DPi / 1.0 T-GDi', 'Gasolina', 5.4, 45],
    ['kia-stonic', 'Kia', 'Stonic', '1.2 DPi / 1.0 T-GDi MHEV', 'Gasolina', 5.6, 45],
    ['kia-ceed', 'Kia', 'Ceed / XCeed', '1.0 / 1.5 T-GDi', 'Gasolina', 5.6, 50],
    ['kia-ceed-d', 'Kia', 'Ceed / XCeed', '1.6 CRDi 115/136 CV', 'Diésel', 4.6, 50],
    ['kia-niro-hev', 'Kia', 'Niro Hybrid', '1.6 GDi HEV 129/141 CV', 'Híbrido', 4.4, 42],
    ['kia-sportage-g', 'Kia', 'Sportage', '1.6 T-GDi 150/160 CV', 'Gasolina', 6.7, 54],
    ['kia-sportage-hev', 'Kia', 'Sportage Hybrid', '1.6 T-GDi HEV 215/230 CV', 'Híbrido', 5.6, 52],
    ['kia-sportage-d', 'Kia', 'Sportage', '1.6 CRDi 136 CV', 'Diésel', 5.1, 54],
    ['kia-sorento-hev', 'Kia', 'Sorento Hybrid', '1.6 T-GDi HEV', 'Híbrido', 6.6, 67],
    // Land Rover
    ['lr-evoque-d', 'Land Rover', 'Range Rover Evoque', 'D165 / D200 MHEV', 'Diésel', 6.4, 65],
    ['lr-disc-sport-d', 'Land Rover', 'Discovery Sport', 'D165 / D200', 'Diésel', 6.6, 65],
    // Lexus
    ['lexus-lbx', 'Lexus', 'LBX', '1.5 Hybrid 136 CV', 'Híbrido', 4.5, 36],
    ['lexus-ux', 'Lexus', 'UX 250h / 300h', '2.0 Hybrid 184/199 CV', 'Híbrido', 5.2, 43],
    ['lexus-nx', 'Lexus', 'NX 350h', '2.5 Hybrid 244 CV', 'Híbrido', 5.7, 55],
    // Mazda
    ['mazda-2-g', 'Mazda', 'Mazda2', '1.5 e-Skyactiv G 90 CV', 'Gasolina', 4.7, 44],
    ['mazda-2-hev', 'Mazda', 'Mazda2 Hybrid', '1.5 Hybrid 116 CV', 'Híbrido', 4.0, 36],
    ['mazda-3', 'Mazda', 'Mazda3', '2.0 / 2.5 e-Skyactiv G / X', 'Gasolina', 5.6, 51],
    ['mazda-cx3', 'Mazda', 'CX-3', '2.0 Skyactiv-G 121 CV', 'Gasolina', 6.2, 48],
    ['mazda-cx30', 'Mazda', 'CX-30', '2.0 / 2.5 e-Skyactiv G / X', 'Gasolina', 5.9, 51],
    ['mazda-cx5-g', 'Mazda', 'CX-5', '2.0 e-Skyactiv G 165 CV', 'Gasolina', 6.6, 56],
    ['mazda-cx5-d', 'Mazda', 'CX-5', '2.2 Skyactiv-D 150/184 CV', 'Diésel', 5.6, 56],
    // Mercedes-Benz
    ['mb-a180', 'Mercedes-Benz', 'Clase A', 'A 180 / A 200 136–163 CV', 'Gasolina', 5.9, 43],
    ['mb-a200d', 'Mercedes-Benz', 'Clase A', 'A 180 d / A 200 d', 'Diésel', 4.9, 43],
    ['mb-b200d', 'Mercedes-Benz', 'Clase B', 'B 180 d / B 200 d', 'Diésel', 5.1, 43],
    ['mb-cla-d', 'Mercedes-Benz', 'CLA', 'CLA 200 d 150 CV', 'Diésel', 4.9, 43],
    ['mb-c220d', 'Mercedes-Benz', 'Clase C', 'C 200 d / C 220 d', 'Diésel', 4.9, 66],
    ['mb-gla-g', 'Mercedes-Benz', 'GLA', 'GLA 180 / GLA 200', 'Gasolina', 6.6, 43],
    ['mb-gla-d', 'Mercedes-Benz', 'GLA', 'GLA 200 d 150 CV', 'Diésel', 5.3, 43],
    ['mb-glb-d', 'Mercedes-Benz', 'GLB', 'GLB 200 d 150 CV', 'Diésel', 5.5, 52],
    ['mb-glc-d', 'Mercedes-Benz', 'GLC', 'GLC 220 d 4MATIC', 'Diésel', 5.5, 62],
    // MG
    ['mg3-hev', 'MG', 'MG3 Hybrid+', 'Hybrid+ 195 CV', 'Híbrido', 4.4, 36],
    ['mg-zs-g', 'MG', 'ZS', '1.5 VTi-Tech 106 CV', 'Gasolina', 6.6, 48],
    ['mg-zs-t', 'MG', 'ZS', '1.0 T-GDi 111 CV', 'Gasolina', 6.6, 48],
    ['mg-zs-hev', 'MG', 'ZS Hybrid+', 'Hybrid+ 196 CV', 'Híbrido', 5.0, 41],
    ['mg-hs-g', 'MG', 'HS', '1.5 T-GDi 162/170 CV', 'Gasolina', 7.4, 55],
    // MINI
    ['mini-cooper-g', 'MINI', 'Cooper 3/5 puertas', 'Cooper C / One 102–156 CV', 'Gasolina', 5.9, 44],
    ['mini-countryman-g', 'MINI', 'Countryman', 'Cooper C 170 CV', 'Gasolina', 6.2, 54],
    ['mini-countryman-d', 'MINI', 'Countryman', 'Cooper D 150 CV', 'Diésel', 4.9, 51],
    // Mitsubishi
    ['mitsu-spacestar', 'Mitsubishi', 'Space Star', '1.2 MPI 71 CV', 'Gasolina', 4.9, 35],
    ['mitsu-colt-hev', 'Mitsubishi', 'Colt Hybrid', '1.6 Hybrid 145 CV', 'Híbrido', 4.2, 39],
    ['mitsu-asx-g', 'Mitsubishi', 'ASX', '1.0 / 1.3 MHEV', 'Gasolina', 5.8, 48],
    ['mitsu-asx-hev', 'Mitsubishi', 'ASX Hybrid', '1.6 HEV 145 CV', 'Híbrido', 4.7, 48],
    // Nissan
    ['nissan-micra', 'Nissan', 'Micra', '1.0 IG-T 92/100 CV', 'Gasolina', 5.4, 41],
    ['nissan-juke', 'Nissan', 'Juke', '1.0 DIG-T 114 CV', 'Gasolina', 5.9, 46],
    ['nissan-juke-hev', 'Nissan', 'Juke Hybrid', '1.6 Hybrid 143 CV', 'Híbrido', 5.0, 46],
    ['nissan-qashqai-g', 'Nissan', 'Qashqai', '1.3 DIG-T mHEV 140/158 CV', 'Gasolina', 6.3, 55],
    ['nissan-qashqai-epower', 'Nissan', 'Qashqai e-POWER', 'e-POWER 190 CV', 'Híbrido', 5.2, 55],
    ['nissan-qashqai-dci', 'Nissan', 'Qashqai (anterior)', '1.5 dCi 110/115 CV', 'Diésel', 4.8, 55],
    ['nissan-xtrail-epower', 'Nissan', 'X-Trail e-POWER', 'e-POWER 204/213 CV', 'Híbrido', 5.9, 55],
    // Opel
    ['opel-corsa', 'Opel', 'Corsa', '1.2 / 1.2 Turbo 75–100 CV', 'Gasolina', 5.3, 44],
    ['opel-corsa-hev', 'Opel', 'Corsa Hybrid', '1.2 Hybrid 100/136 CV', 'Híbrido', 4.6, 44],
    ['opel-corsa-d', 'Opel', 'Corsa', '1.5 D 100 CV', 'Diésel', 4.1, 41],
    ['opel-crossland', 'Opel', 'Crossland', '1.2 Turbo 110/130 CV', 'Gasolina', 5.9, 45],
    ['opel-mokka', 'Opel', 'Mokka', '1.2 Turbo 100/136 CV', 'Gasolina', 5.6, 44],
    ['opel-astra', 'Opel', 'Astra', '1.2 Turbo / Hybrid 136 CV', 'Gasolina', 5.4, 52],
    ['opel-astra-d', 'Opel', 'Astra', '1.5 / 1.6 CDTi 110–130 CV', 'Diésel', 4.7, 50],
    ['opel-grandland-g', 'Opel', 'Grandland', '1.2 Turbo / Hybrid 136 CV', 'Gasolina', 5.9, 53],
    ['opel-insignia-d', 'Opel', 'Insignia', '1.5 / 2.0 Diesel', 'Diésel', 5.1, 62],
    ['opel-zafira-d', 'Opel', 'Zafira / Combo', '1.5 / 2.0 Diesel', 'Diésel', 5.6, 55],
    // Peugeot
    ['peugeot-206-207', 'Peugeot', '206 / 207', '1.4 / 1.6 HDi', 'Diésel', 4.7, 50],
    ['peugeot-208-g', 'Peugeot', '208', '1.2 PureTech 75/100 CV', 'Gasolina', 5.2, 44],
    ['peugeot-208-hev', 'Peugeot', '208 Hybrid', 'Hybrid 100/136 CV', 'Híbrido', 4.5, 44],
    ['peugeot-208-d', 'Peugeot', '208', '1.5 BlueHDi 100 CV', 'Diésel', 4.1, 41],
    ['peugeot-2008-g', 'Peugeot', '2008', '1.2 PureTech 100/130 CV', 'Gasolina', 5.6, 44],
    ['peugeot-2008-hev', 'Peugeot', '2008 Hybrid', 'Hybrid 136 CV', 'Híbrido', 4.9, 44],
    ['peugeot-2008-d', 'Peugeot', '2008', '1.5 BlueHDi 110/130 CV', 'Diésel', 4.6, 41],
    ['peugeot-308-g', 'Peugeot', '308', '1.2 PureTech / Hybrid 136', 'Gasolina', 5.4, 52],
    ['peugeot-308-d', 'Peugeot', '308', '1.5 / 1.6 BlueHDi 130 CV', 'Diésel', 4.6, 52],
    ['peugeot-408-hev', 'Peugeot', '408 Hybrid', 'Hybrid 136 CV', 'Híbrido', 5.1, 52],
    ['peugeot-3008-hev', 'Peugeot', '3008 Hybrid', 'Hybrid 136 CV', 'Híbrido', 5.5, 55],
    ['peugeot-3008-d', 'Peugeot', '3008', '1.5 BlueHDi 130 CV', 'Diésel', 5.1, 53],
    ['peugeot-5008-hev', 'Peugeot', '5008 Hybrid', 'Hybrid 136 CV', 'Híbrido', 5.8, 55],
    ['peugeot-5008-d', 'Peugeot', '5008', '1.5 BlueHDi 130 CV', 'Diésel', 5.3, 56],
    ['peugeot-rifter', 'Peugeot', 'Rifter / Partner', '1.5 BlueHDi 100/130 CV', 'Diésel', 5.5, 50],
    // Renault
    ['renault-clio-tce', 'Renault', 'Clio', '1.0 TCe 90 CV', 'Gasolina', 5.2, 42],
    ['renault-clio-glp', 'Renault', 'Clio GLP', '1.0 TCe 100 CV GLP', 'GLP', 6.9, 39],
    ['renault-clio-hev', 'Renault', 'Clio E-Tech', 'Full Hybrid 145 CV', 'Híbrido', 4.2, 39],
    ['renault-clio-dci', 'Renault', 'Clio', '1.5 Blue dCi 85/100 CV', 'Diésel', 4.2, 39],
    ['renault-captur-tce', 'Renault', 'Captur', '1.0 / 1.3 TCe 90–140 CV', 'Gasolina', 5.8, 48],
    ['renault-captur-glp', 'Renault', 'Captur GLP', '1.0 TCe 100 CV GLP', 'GLP', 7.7, 48],
    ['renault-captur-hev', 'Renault', 'Captur E-Tech', 'Full Hybrid 145 CV', 'Híbrido', 4.7, 48],
    ['renault-symbioz', 'Renault', 'Symbioz E-Tech', 'Full Hybrid 145 CV', 'Híbrido', 4.7, 48],
    ['renault-megane-g', 'Renault', 'Mégane', '1.3 TCe 140 CV', 'Gasolina', 5.8, 47],
    ['renault-megane-dci', 'Renault', 'Mégane', '1.5 Blue dCi 115 CV', 'Diésel', 4.5, 45],
    ['renault-arkana-hev', 'Renault', 'Arkana E-Tech', 'Full Hybrid 145 CV', 'Híbrido', 4.7, 50],
    ['renault-austral-hev', 'Renault', 'Austral E-Tech', 'Full Hybrid 200 CV', 'Híbrido', 4.7, 55],
    ['renault-kadjar-dci', 'Renault', 'Kadjar / Scénic', '1.5 Blue dCi 115 CV', 'Diésel', 4.9, 55],
    ['renault-kangoo-dci', 'Renault', 'Kangoo', '1.5 Blue dCi 95/115 CV', 'Diésel', 5.3, 54],
    // SEAT
    ['seat-ibiza', 'SEAT', 'Ibiza', '1.0 TSI 95/115 CV', 'Gasolina', 5.2, 40],
    ['seat-ibiza-mpi', 'SEAT', 'Ibiza', '1.0 MPI 80 CV', 'Gasolina', 5.3, 40],
    ['seat-ibiza-tdi', 'SEAT', 'Ibiza (anterior)', '1.6 TDI 95/105 CV', 'Diésel', 4.3, 45],
    ['seat-arona', 'SEAT', 'Arona', '1.0 TSI 95/115 CV', 'Gasolina', 5.4, 40],
    ['seat-leon-tsi', 'SEAT', 'León', '1.0 / 1.5 TSI / eTSI 115–150 CV', 'Gasolina', 5.6, 45],
    ['seat-leon-tdi', 'SEAT', 'León', '1.6 / 2.0 TDI 115–150 CV', 'Diésel', 4.5, 45],
    ['seat-ateca-tsi', 'SEAT', 'Ateca', '1.0 / 1.5 TSI 115–150 CV', 'Gasolina', 6.4, 50],
    ['seat-ateca-tdi', 'SEAT', 'Ateca', '2.0 TDI 150 CV', 'Diésel', 5.1, 50],
    ['seat-tarraco-tdi', 'SEAT', 'Tarraco', '2.0 TDI 150 CV', 'Diésel', 5.5, 58],
    ['seat-altea-tdi', 'SEAT', 'Altea / Toledo', '1.6 / 2.0 TDI', 'Diésel', 5.0, 55],
    // Škoda
    ['skoda-fabia', 'Škoda', 'Fabia', '1.0 MPI / TSI 80–115 CV', 'Gasolina', 5.1, 40],
    ['skoda-scala', 'Škoda', 'Scala', '1.0 / 1.5 TSI 115–150 CV', 'Gasolina', 5.4, 50],
    ['skoda-kamiq', 'Škoda', 'Kamiq', '1.0 / 1.5 TSI 95–150 CV', 'Gasolina', 5.5, 50],
    ['skoda-octavia-tsi', 'Škoda', 'Octavia', '1.5 TSI / e-TEC 150 CV', 'Gasolina', 5.2, 45],
    ['skoda-octavia-tdi', 'Škoda', 'Octavia', '2.0 TDI 115/150 CV', 'Diésel', 4.4, 45],
    ['skoda-karoq-tsi', 'Škoda', 'Karoq', '1.5 TSI 150 CV', 'Gasolina', 6.2, 50],
    ['skoda-karoq-tdi', 'Škoda', 'Karoq', '2.0 TDI 115/150 CV', 'Diésel', 5.0, 50],
    ['skoda-kodiaq-tdi', 'Škoda', 'Kodiaq', '2.0 TDI 150 CV', 'Diésel', 5.5, 55],
    ['skoda-superb-tdi', 'Škoda', 'Superb', '2.0 TDI 150 CV', 'Diésel', 4.9, 66],
    // Subaru
    ['subaru-crosstrek', 'Subaru', 'Crosstrek / XV', '2.0 e-Boxer Hybrid', 'Híbrido', 7.7, 48],
    ['subaru-forester', 'Subaru', 'Forester', '2.0 e-Boxer Hybrid', 'Híbrido', 8.1, 48],
    // Suzuki
    ['suzuki-ignis', 'Suzuki', 'Ignis', '1.2 Mild Hybrid', 'Gasolina', 4.9, 32],
    ['suzuki-swift', 'Suzuki', 'Swift', '1.2 Mild Hybrid 83 CV', 'Gasolina', 4.4, 37],
    ['suzuki-vitara', 'Suzuki', 'Vitara', '1.4 Mild Hybrid 129 CV', 'Gasolina', 5.4, 47],
    ['suzuki-vitara-hev', 'Suzuki', 'Vitara Strong Hybrid', '1.5 Strong Hybrid 116 CV', 'Híbrido', 5.3, 47],
    ['suzuki-scross', 'Suzuki', 'S-Cross', '1.4 Mild Hybrid 129 CV', 'Gasolina', 5.5, 47],
    ['suzuki-swace', 'Suzuki', 'Swace', '1.8 Hybrid 140 CV', 'Híbrido', 4.5, 43],
    // Toyota
    ['toyota-aygox', 'Toyota', 'Aygo X Cross', '1.0 72 CV', 'Gasolina', 4.8, 35],
    ['toyota-yaris', 'Toyota', 'Yaris Hybrid', '120H / 130H Hybrid', 'Híbrido', 4.0, 36],
    ['toyota-yaris-g', 'Toyota', 'Yaris (gasolina)', '1.0 / 1.5 VVT-i', 'Gasolina', 5.2, 42],
    ['toyota-yaris-cross', 'Toyota', 'Yaris Cross Hybrid', '120H / 130H Hybrid', 'Híbrido', 4.5, 36],
    ['toyota-corolla', 'Toyota', 'Corolla Hybrid', '140H Hybrid', 'Híbrido', 4.5, 43],
    ['toyota-corolla-200', 'Toyota', 'Corolla Hybrid 200H', '200H Hybrid 196 CV', 'Híbrido', 4.7, 43],
    ['toyota-corolla-cross', 'Toyota', 'Corolla Cross', '140H / 200H Hybrid', 'Híbrido', 5.1, 43],
    ['toyota-auris', 'Toyota', 'Auris Hybrid', '1.8 Hybrid 136 CV', 'Híbrido', 4.4, 45],
    ['toyota-prius', 'Toyota', 'Prius', '1.8 Hybrid 122/136 CV', 'Híbrido', 4.2, 43],
    ['toyota-chr', 'Toyota', 'C-HR Hybrid', '140H / 200H Hybrid', 'Híbrido', 4.7, 43],
    ['toyota-camry', 'Toyota', 'Camry Hybrid', '220H Hybrid 218 CV', 'Híbrido', 5.3, 50],
    ['toyota-rav4', 'Toyota', 'RAV4 Hybrid', '220H Hybrid 218/222 CV', 'Híbrido', 5.7, 55],
    ['toyota-proace-city', 'Toyota', 'Proace City Verso', '1.5 D 100/130 CV', 'Diésel', 5.5, 50],
    // Volkswagen
    ['vw-polo', 'Volkswagen', 'Polo', '1.0 TSI 95/115 CV', 'Gasolina', 5.2, 40],
    ['vw-polo-tdi', 'Volkswagen', 'Polo (anterior)', '1.6 TDI 95 CV', 'Diésel', 4.3, 45],
    ['vw-golf-tsi', 'Volkswagen', 'Golf', '1.0 / 1.5 TSI / eTSI 115–150 CV', 'Gasolina', 5.5, 50],
    ['vw-golf-tdi', 'Volkswagen', 'Golf', '1.6 / 2.0 TDI 115–150 CV', 'Diésel', 4.4, 50],
    ['vw-taigo', 'Volkswagen', 'Taigo', '1.0 TSI 95/115 CV', 'Gasolina', 5.5, 40],
    ['vw-tcross', 'Volkswagen', 'T-Cross', '1.0 TSI 95/115 CV', 'Gasolina', 5.7, 40],
    ['vw-troc', 'Volkswagen', 'T-Roc', '1.0 / 1.5 TSI 115–150 CV', 'Gasolina', 6.0, 50],
    ['vw-troc-tdi', 'Volkswagen', 'T-Roc', '2.0 TDI 115/150 CV', 'Diésel', 4.8, 50],
    ['vw-tiguan-tsi', 'Volkswagen', 'Tiguan', '1.5 eTSI 130/150 CV', 'Gasolina', 6.3, 55],
    ['vw-tiguan-tdi', 'Volkswagen', 'Tiguan', '2.0 TDI 150 CV', 'Diésel', 5.4, 58],
    ['vw-passat-tdi', 'Volkswagen', 'Passat', '2.0 TDI 150 CV', 'Diésel', 4.9, 66],
    ['vw-touran-tdi', 'Volkswagen', 'Touran', '2.0 TDI 122/150 CV', 'Diésel', 5.2, 58],
    ['vw-caddy-tdi', 'Volkswagen', 'Caddy', '2.0 TDI 102/122 CV', 'Diésel', 5.0, 50],
    ['vw-transporter', 'Volkswagen', 'Transporter / Multivan', '2.0 TDI 150 CV', 'Diésel', 6.9, 70],
    // Volvo
    ['volvo-xc40', 'Volvo', 'XC40', 'B3 / B4 Mild Hybrid', 'Gasolina', 6.6, 54],
    ['volvo-xc40-d', 'Volvo', 'XC40 (anterior)', 'D3 150 CV', 'Diésel', 5.3, 54],
    ['volvo-xc60-g', 'Volvo', 'XC60', 'B4 / B5 Mild Hybrid', 'Gasolina', 7.4, 71],
    ['volvo-xc60-d', 'Volvo', 'XC60', 'D4 / B4 Diesel 190–197 CV', 'Diésel', 6.2, 71],
    ['volvo-v60-d', 'Volvo', 'V60 / S60', 'D3 / D4 / B4 Diesel', 'Diésel', 5.2, 60],
  ].map(([id, brand, model, motor, type, cons, tank]) => ({
    id,
    brand,
    name: brand === 'Genérico' ? `${model} (genérico)` : `${brand} ${model}`,
    motor,
    type,
    cons,
    tank,
  }));

  const FUEL_LABELS = {
    'Precio Gasolina 95 E5': 'Gasolina 95 E5',
    'Precio Gasolina 95 E5 Premium': 'Gasolina 95 E5 Premium',
    'Precio Gasolina 95 E10': 'Gasolina 95 E10',
    'Precio Gasolina 95 E25': 'Gasolina 95 E25',
    'Precio Gasolina 95 E85': 'Gasolina 95 E85',
    'Precio Gasolina 98 E5': 'Gasolina 98 E5',
    'Precio Gasolina 98 E10': 'Gasolina 98 E10',
    'Precio Gasolina Renovable': 'Gasolina renovable',
    'Precio Gasoleo A': 'Diésel (Gasóleo A)',
    'Precio Gasoleo Premium': 'Diésel Premium',
    'Precio Gasoleo B': 'Gasóleo B (agrícola)',
    'Precio Diésel Renovable': 'Diésel renovable',
    'Precio Biodiesel': 'Biodiésel',
    'Precio Bioetanol': 'Bioetanol',
    'Precio Gases licuados del petróleo': 'GLP (autogás)',
    'Precio Gas Natural Comprimido': 'GNC',
    'Precio Gas Natural Licuado': 'GNL',
    'Precio Biogas Natural Comprimido': 'Biogás comprimido',
    'Precio Biogas Natural Licuado': 'Biogás licuado',
    'Precio Hidrogeno': 'Hidrógeno',
    'Precio Metanol': 'Metanol',
    'Precio Amoniaco': 'Amoniaco',
    'Precio Adblue': 'AdBlue',
  };
  const FUEL_ORDER = Object.keys(FUEL_LABELS);
  const KG_RE = /Gas Natural|Biogas|Hidrogeno/;

  const BRAND_RULES = [
    ['Repsol', /\bREPSOL\b/],
    ['Moeve / Cepsa', /\b(MOEVE|CEPSA)\b/],
    ['BP', /(^|[^A-Z])BP([^A-Z]|$)/],
    ['Galp', /\bGALP\b/],
    ['Shell', /\bSHELL\b/],
    ['Ballenoil', /BALLENOIL/],
    ['Plenoil', /PLENOIL/],
    ['Plenergy', /PLENERGY/],
    ['Petroprix', /PETROPRIX/],
    ['Petronor', /PETRONOR/],
    ['Campsa', /\bCAMPSA\b/],
    ['Carrefour', /CARREFOUR/],
    ['Alcampo', /ALCAMPO/],
    ['Eroski', /EROSKI/],
    ['Costco', /COSTCO/],
    ['Avia', /\bAVIA\b/],
    ['Q8', /\bQ8\b/],
    ['Esclatoil', /ESCLATOIL/],
    ['bonÀrea', /\bBON ?AREA\b/],
    ['Valcarce', /VALCARCE/],
    ['Agla', /\bAGLA\b/],
    ['HAM', /\bHAM\b/],
    ['Eni / Agip', /\b(ENI|AGIP)\b/],
    ['Beroil', /BEROIL/],
    ['GasExpress', /GAS ?EXPRESS/],
    ['Meroil', /MEROIL/],
    ['Tamoil', /TAMOIL/],
    ['Disa', /\bDISA\b/],
    ['Petrocat', /PETROCAT/],
    ['Easygas', /EASY ?GAS/],
    ['Autonetoil', /AUTONET/],
    ['Naturgy', /NATURGY/],
    ['Molgas', /MOLGAS/],
  ];
  const OTHER_BRAND = 'Otras / independientes';

  // ---------------------------------------------------------------- Estado
  const prefs = loadPrefs();
  const savedCar = CAR_MODELS.find(c => c.id === prefs.carId) || null;
  const state = {
    record: null,
    source: null,
    stations: [],
    fuel: FUELS.find(f => f.id === prefs.fuel) || FUELS[0],
    colorRef: prefs.colorRef === 'prov' ? 'prov' : 'nat',
    radiusKm: prefs.radius === 10 ? 10 : 5,
    liters: clampNum(prefs.liters, 1, 500, 50),
    cons: clampNum(prefs.cons, 0.5, 200, savedCar ? savedCar.cons : 6.5),
    carModel: savedCar,
    tab: 'explore',
    brand: '',
    filter: null,
    markers: new Map(),
    visible: [],
    stats: null,
    places: null,
    brands: [],
    user: null,
    loading: false,
    // Distancia real por carretera activa en "¿Compensa? -> Comparar"
    calcRoad: null,       // {oneWayKm, backKm, roundTripKm, oneWayMin, approx}
    calcStations: 'national', // 'national' | { a, b } | null
    route: {
      from: null,
      to: null,
      pickTarget: null,
      data: null,
      matches: [],
      leg: 'all',
      cache: new Map(),
    },
    bestOrigin: null,
    bestLastOrigin: null,
    bestCache: null,      // { key, origin, radius, totalInRadius, candidates, roads, anyReal }
  };

  // ---------------------------------------------------------------- Utilidades
  const $ = (sel) => document.querySelector(sel);

  function clampNum(v, min, max, fallback) {
    const n = Number(v);
    return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
  }

  function parseNum(v) {
    if (v === null || v === undefined) return NaN;
    const t = String(v).trim();
    if (!t) return NaN;
    return parseFloat(t.replace(',', '.'));
  }

  function norm(s) {
    return (s || '').toString().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  }

  function slugify(s) {
    return norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  function esc(s) {
    return (s === null || s === undefined ? '' : String(s))
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  const SMALL_WORDS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'e', 'a', 'en', 'd', 'l']);
  function titleCase(s) {
    if (!s) return '';
    return s.toLowerCase().replace(/[\p{L}\p{N}ºª'’.]+/gu, (w, idx) =>
      idx > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1));
  }

  function prettyProvince(p) {
    if (!p) return '';
    const m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(p.trim());
    const base = m ? `${m[2]} ${m[1]}` : p;
    return base.split('/').map(x => titleCase(x.trim())).join(' / ');
  }

  function fmtPrice(p, decimals = 3) {
    return Number.isFinite(p) ? p.toFixed(decimals).replace('.', ',') : '–';
  }
  const fmtEur = (n) => Number.isFinite(n) ? `${n.toFixed(2).replace('.', ',')} €` : '–';
  const fmtInt = (n) => Math.round(n).toLocaleString('es-ES');
  const pad = (n) => String(n).padStart(2, '0');
  const todayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fmtDate = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  const fmtTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

  function fmtDur(min) {
    if (!Number.isFinite(min)) return '–';
    const r = Math.max(1, Math.round(min));
    const h = Math.floor(r / 60), m = r % 60;
    return h ? `${h} h ${pad(m)} min` : `${m} min`;
  }

  function parseApiDate(s) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s || '');
    return m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0)) : null;
  }

  function haversineKm(a, b) {
    const R = 6371, toRad = (x) => x * Math.PI / 180;
    const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const fmtKm = (km) => km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1).replace('.', ',')} km`;

  function debounce(fn, ms) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  }

  function quantile(sorted, q) {
    if (!sorted.length) return NaN;
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))];
  }

  function loadPrefs() {
    try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; }
  }
  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({
        fuel: state.fuel.id,
        colorRef: state.colorRef,
        radius: state.radiusKm,
        liters: state.liters,
        cons: state.cons,
        carId: state.carModel ? state.carModel.id : null,
      }));
    } catch { /* modo privado */ }
  }

  let toastTimer;
  function toast(msg, ms = 3600) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }

  function showBanner(msg) {
    $('#bannerText').textContent = msg;
    $('#banner').hidden = false;
  }
  const hideBanner = () => { $('#banner').hidden = true; };

  // ---------------------------------------------------------------- IndexedDB
  let dbPromise = null;
  function idbOpen() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB no disponible'));
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error('IndexedDB bloqueada'));
      });
      dbPromise.catch(() => { dbPromise = null; });
    }
    return dbPromise;
  }

  async function idbGet(key) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(key, value) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transacción abortada'));
    });
  }

  // ---------------------------------------------------------------- Descarga MITECO
  async function downloadDataset(onProgress) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(API_URL, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`El Ministerio respondió HTTP ${res.status}`);

      let text;
      const total = Number(res.headers.get('Content-Length')) || 0;
      if (res.body && res.body.getReader) {
        const reader = res.body.getReader();
        const chunks = [];
        let received = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.length;
          onProgress && onProgress(received, total);
        }
        text = await new Blob(chunks).text();
      } else {
        text = await res.text();
      }

      const json = JSON.parse(text);
      if (!json || !Array.isArray(json.ListaEESSPrecio) || !json.ListaEESSPrecio.length) {
        throw new Error('Respuesta del Ministerio sin estaciones');
      }
      if (json.ResultadoConsulta && json.ResultadoConsulta !== 'OK') {
        throw new Error(`Resultado de la consulta: ${json.ResultadoConsulta}`);
      }
      const now = new Date();
      return {
        record: {
          fecha: json.Fecha || '',
          downloadedAt: now.toISOString(),
          dayKey: todayKey(now),
          count: json.ListaEESSPrecio.length,
          bytes: text.length,
          json: text,
        },
        data: json,
      };
    } catch (err) {
      if (err.name === 'AbortError') throw new Error('Tiempo de espera agotado al descargar los precios');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------------------------------------------------------------- Normalización
  function brandOf(rotulo) {
    const r = norm(rotulo).toUpperCase();
    for (const [name, re] of BRAND_RULES) if (re.test(r)) return name;
    return null;
  }

  function normalizeStations(list) {
    const out = [];
    let invalid = 0;
    for (const r of list) {
      const lat = parseNum(r['Latitud']);
      const lng = parseNum(r['Longitud (WGS84)']);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 27 || lat > 44.5 || lng < -18.8 || lng > 4.8) {
        invalid++;
        continue;
      }
      const prices = {};
      let nPrices = 0;
      for (const k in r) {
        if (k.startsWith('Precio ')) {
          const v = parseNum(r[k]);
          if (v > 0 && v < 30) { prices[k] = v; nPrices++; }
        }
      }
      if (!nPrices) { invalid++; continue; }

      const rotulo = (r['Rótulo'] || '').trim();
      const provRaw = (r['Provincia'] || '').trim();
      const provName = prettyProvince(provRaw);
      const mun = (r['Municipio'] || '').trim();
      const provKey = r['IDProvincia'] || norm(provRaw);
      const s = {
        id: String(r['IDEESS']),
        lat, lng,
        rotulo: rotulo || 'Sin rótulo',
        brandKnown: brandOf(rotulo),
        brand: null,
        dir: titleCase((r['Dirección'] || '').trim()),
        loc: titleCase((r['Localidad'] || '').trim()),
        mun,
        munKey: provKey + '|' + norm(mun),
        provRaw, provName, provKey,
        provSlug: slugify(provName),
        cp: (r['C.P.'] || '').trim(),
        horario: (r['Horario'] || '').trim(),
        margen: r['Margen'],
        venta: r['Tipo Venta'],
        prices,
      };
      s.search = norm([rotulo, s.brandKnown, s.dir, s.loc, mun, provRaw, provName, s.cp].join(' '));
      out.push(s);
    }
    if (invalid) console.info(`[gasolineras] ${invalid} estaciones descartadas`);
    return out;
  }

  function buildBrands() {
    const freq = new Map();
    for (const s of state.stations) {
      if (s.brandKnown) continue;
      const k = norm(s.rotulo).toUpperCase().replace(/\s+/g, ' ');
      freq.set(k, (freq.get(k) || 0) + 1);
    }
    const counts = new Map();
    for (const s of state.stations) {
      if (s.brandKnown) s.brand = s.brandKnown;
      else {
        const k = norm(s.rotulo).toUpperCase().replace(/\s+/g, ' ');
        const generic = /^(N[ºO°]?\s*[\d.]+|SIN ROTULO|-+|\.+)$/.test(k) || k.length < 2;
        s.brand = !generic && freq.get(k) >= 15 ? titleCase(k) : OTHER_BRAND;
      }
      counts.set(s.brand, (counts.get(s.brand) || 0) + 1);
    }
    state.brands = [...counts.entries()]
      .sort((a, b) => (a[0] === OTHER_BRAND) - (b[0] === OTHER_BRAND) || b[1] - a[1] || a[0].localeCompare(b[0], 'es'));

    const sel = $('#brandSelect');
    const prev = state.brand;
    sel.innerHTML = '<option value="">Todas las marcas</option>' +
      state.brands.map(([b, n]) => `<option value="${esc(b)}">${esc(b)} (${fmtInt(n)})</option>`).join('');
    if (prev && counts.has(prev)) sel.value = prev; else { sel.value = ''; state.brand = ''; }
  }

  function buildPlaceIndex() {
    const provs = new Map(), muns = new Map(), cps = new Map();
    for (const s of state.stations) {
      let p = provs.get(s.provKey);
      if (!p) provs.set(s.provKey, p = {
        type: 'prov', key: s.provKey, slug: s.provSlug, label: s.provName,
        n: 0, sLat: 0, sLng: 0, nk: norm(s.provName + ' ' + s.provRaw),
      });
      p.n++; p.sLat += s.lat; p.sLng += s.lng;

      let m = muns.get(s.munKey);
      if (!m) muns.set(s.munKey, m = {
        type: 'mun', key: s.munKey, slug: slugify(s.mun), label: s.mun, sub: s.provName,
        n: 0, sLat: 0, sLng: 0, nk: norm(s.mun),
      });
      m.n++; m.sLat += s.lat; m.sLng += s.lng;

      if (s.cp) {
        let c = cps.get(s.cp);
        if (!c) cps.set(s.cp, c = {
          type: 'cp', key: s.cp, label: s.cp, sub: s.loc,
          n: 0, sLat: 0, sLng: 0, nk: s.cp,
        });
        c.n++; c.sLat += s.lat; c.sLng += s.lng;
      }
    }
    const fin = (arr) => arr.map(x => ({ ...x, lat: x.sLat / x.n, lng: x.sLng / x.n }));
    state.places = {
      provs: fin([...provs.values()]),
      muns: fin([...muns.values()]),
      cps: fin([...cps.values()]),
    };
  }

  // ---------------------------------------------------------------- Mapa (IGN España CC BY 4.0)
  let map, cluster, legend, userLayer, routeLayer, detourLayer, bestLayer, locateBtn;

  function initMap() {
    map = L.map('map', {
      center: SPAIN_CENTER,
      zoom: SPAIN_ZOOM,
      minZoom: 4,
      zoomControl: true,
      preferCanvas: false,
      worldCopyJump: false,
    });

    const ignAttr = '&copy; <a href="https://www.ign.es/" target="_blank" rel="noopener">IGN España (CC BY 4.0)</a>';
    const ignBase = L.tileLayer(
      'https://www.ign.es/wmts/ign-base?layer=IGNBaseTodo&style=default&tilematrixset=GoogleMapsCompatible&Service=WMTS&Request=GetTile&Version=1.0.0&Format=image%2Fjpeg&TileMatrix={z}&TileCol={x}&TileRow={y}',
      { maxZoom: 20, attribution: ignAttr }
    ).addTo(map);
    const ignGray = L.tileLayer(
      'https://www.ign.es/wmts/ign-base?layer=IGNBase-gris&style=default&tilematrixset=GoogleMapsCompatible&Service=WMTS&Request=GetTile&Version=1.0.0&Format=image%2Fjpeg&TileMatrix={z}&TileCol={x}&TileRow={y}',
      { maxZoom: 20, attribution: ignAttr }
    );
    const ignSat = L.tileLayer(
      'https://www.ign.es/wmts/pnoa-ma?layer=OI.OrthoimageCoverage&style=default&tilematrixset=GoogleMapsCompatible&Service=WMTS&Request=GetTile&Version=1.0.0&Format=image%2Fjpeg&TileMatrix={z}&TileCol={x}&TileRow={y}',
      { maxZoom: 20, attribution: '&copy; <a href="https://pnoa.ign.es/" target="_blank" rel="noopener">PNOA · IGN España (CC BY 4.0)</a>' }
    );
    L.control.layers({ 'IGN España': ignBase, 'IGN Gris claro': ignGray, 'IGN Satélite': ignSat }, null, { position: 'topright' }).addTo(map);
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

    const Locate = L.Control.extend({
      options: { position: 'topleft' },
      onAdd() {
        const wrap = L.DomUtil.create('div', 'leaflet-bar');
        const btn = L.DomUtil.create('a', 'map-btn', wrap);
        btn.href = '#';
        btn.title = 'Gasolineras cerca de mí';
        btn.setAttribute('role', 'button');
        btn.setAttribute('aria-label', 'Gasolineras cerca de mí');
        btn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="3.5" fill="currentColor"/><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 1v3M12 20v3M1 12h3M20 12h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
        L.DomEvent.disableClickPropagation(wrap);
        L.DomEvent.on(btn, 'click', (e) => { L.DomEvent.preventDefault(e); locateUser(); });
        locateBtn = btn;
        return wrap;
      },
    });
    new Locate().addTo(map);

    const Legend = L.Control.extend({
      options: { position: 'bottomright' },
      onAdd() {
        const d = L.DomUtil.create('div', 'legend');
        L.DomEvent.disableClickPropagation(d);
        this._div = d;
        return d;
      },
      update(html) { if (this._div) this._div.innerHTML = html; },
    });
    legend = new Legend().addTo(map);

    cluster = L.markerClusterGroup({
      chunkedLoading: true,
      chunkInterval: 120,
      chunkDelay: 16,
      chunkProgress: onChunkProgress,
      maxClusterRadius: (z) => (z <= 7 ? 70 : z <= 10 ? 60 : 45),
      disableClusteringAtZoom: 14,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      removeOutsideVisibleBounds: true,
      iconCreateFunction: clusterIcon,
    });
    map.addLayer(cluster);

    userLayer = L.layerGroup().addTo(map);
    routeLayer = L.layerGroup().addTo(map);
    detourLayer = L.layerGroup().addTo(map);
    bestLayer = L.layerGroup().addTo(map);

    const updateLabels = () => map.getContainer().classList.toggle('show-labels', map.getZoom() >= LABEL_ZOOM);
    map.on('zoomend', updateLabels);
    updateLabels();
    map.on('moveend', debounce(updateList, 120));
    map.on('click', (e) => {
      closeSuggestions();
      if (state.route.pickTarget) handleMapPick(e.latlng);
    });

    map.on('popupopen', (e) => {
      const btn = e.popup.getElement()?.querySelector('[data-compare-id]');
      if (btn) {
        btn.addEventListener('click', () => {
          const st = state.markers.get(btn.dataset.compareId)?._st;
          if (st) openCompareWithStation(st);
        });
      }
    });
  }

  const CLASS_NAMES = ['cheap', 'mid', 'exp'];

  function clusterIcon(c) {
    const ms = c.getAllChildMarkers();
    let min = Infinity, sum = 0;
    for (const m of ms) {
      if (m._price < min) min = m._price;
      sum += m._cls;
    }
    const avgCls = sum / ms.length;
    const cls = avgCls < 0.75 ? 'cheap' : avgCls <= 1.25 ? 'mid' : 'exp';
    const n = c.getChildCount();
    const size = n < 10 ? 38 : n < 100 ? 44 : n < 1000 ? 52 : 60;
    return L.divIcon({
      className: 'cl-icon',
      iconSize: [size, size],
      html: `<div class="cl ${cls}" title="${n} gasolineras · desde ${fmtPrice(min)} ${state.fuel.unit}"><b>${fmtInt(n)}</b><small>${fmtPrice(min)}</small></div>`,
    });
  }

  let renderBusy = false, pendingRender = null, pendingFocus = null;
  function renderMarkers(markers) {
    if (renderBusy) { pendingRender = markers; return; }
    renderBusy = true;
    cluster.clearLayers();
    if (!markers.length) { finishRender(); return; }
    cluster.addLayers(markers);
  }
  function onChunkProgress(done, total) {
    const bar = $('#markerProgress');
    if (done < total) {
      bar.hidden = false;
      bar.firstElementChild.style.width = `${Math.round((done / total) * 100)}%`;
    } else {
      bar.hidden = true;
      finishRender();
    }
  }
  function finishRender() {
    renderBusy = false;
    setTimeout(() => {
      if (pendingRender) {
        const m = pendingRender;
        pendingRender = null;
        renderMarkers(m);
      } else if (pendingFocus) {
        const s = pendingFocus;
        pendingFocus = null;
        focusStation(s);
      }
    }, 0);
  }

  function refClass(s, p) {
    const st = state.stats;
    let ref = st.nat;
    if (state.colorRef === 'prov') {
      const pr = st.byProv.get(s.provKey);
      if (pr && pr.n >= 5) ref = pr;
    }
    return p <= ref.p33 ? 0 : p <= ref.p66 ? 1 : 2;
  }

  function computeStats() {
    const key = state.fuel.key;
    const all = [];
    const byProvArr = new Map();
    for (const s of state.stations) {
      const p = s.prices[key];
      if (!(p > 0)) continue;
      all.push(p);
      let a = byProvArr.get(s.provKey);
      if (!a) byProvArr.set(s.provKey, a = []);
      a.push(p);
    }
    const summarize = (arr) => {
      arr.sort((a, b) => a - b);
      const sum = arr.reduce((acc, v) => acc + v, 0);
      return { n: arr.length, avg: arr.length ? sum / arr.length : NaN, min: arr[0], max: arr[arr.length - 1], p33: quantile(arr, 1 / 3), p66: quantile(arr, 2 / 3) };
    };
    const byProv = new Map();
    for (const [k, a] of byProvArr) byProv.set(k, summarize(a));
    state.stats = { nat: summarize(all), byProv };
  }

  function rebuildMarkers() {
    computeStats();
    const key = state.fuel.key;
    const unit = state.fuel.unit;
    state.markers = new Map();
    for (const s of state.stations) {
      const p = s.prices[key];
      if (!(p > 0)) continue;
      const cls = refClass(s, p);
      const icon = L.divIcon({
        className: 'st-icon',
        iconSize: null,
        popupAnchor: [0, -24],
        html: `<div class="pin ${CLASS_NAMES[cls]}"><span class="dot"></span><span class="lbl">${fmtPrice(p)} €</span></div>`,
      });
      const m = L.marker([s.lat, s.lng], { icon, title: `${s.rotulo} · ${fmtPrice(p)} ${unit}`, riseOnHover: true });
      m._st = s;
      m._price = p;
      m._cls = cls;
      m.bindPopup(() => popupHtml(s), { maxWidth: 335, minWidth: 255, autoPanPadding: [30, 30] });
      state.markers.set(s.id, m);
    }
    applyFilters();
    updateLegend();
    updateNationalStats();
    renderProvinceGrid();
    syncFuelSelectors();
    refreshCalcPricesForFuel();
    if (state.route.data) evaluateStationsOnRoute();
    if (state.bestLastOrigin) {
      state.bestCache = null;
      computeBestRealStations({ fit: false });
    }
    $('#listFuel').textContent = `${state.fuel.label} ${state.fuel.sub}`;
  }

  function applyFilters({ fit = false } = {}) {
    const key = state.fuel.key;
    const vis = [];
    const markers = [];
    for (const s of state.stations) {
      if (!(s.prices[key] > 0)) continue;
      if (state.brand && s.brand !== state.brand) continue;
      if (state.filter && !state.filter.test(s)) continue;
      vis.push(s);
      markers.push(state.markers.get(s.id));
    }
    state.visible = vis;
    renderMarkers(markers);
    if (fit && vis.length) {
      const b = L.latLngBounds(vis.map(s => [s.lat, s.lng]));
      map.fitBounds(b, { padding: [40, 40], maxZoom: 14 });
    } else {
      updateList();
    }
    if (fit && !vis.length) toast(`No hay gasolineras con ${state.fuel.label} ${state.fuel.sub} que coincidan con el filtro`);
  }

  function updateLegend() {
    const st = state.stats.nat;
    const u = state.fuel.unit;
    let rows;
    if (state.colorRef === 'nat' && st.n) {
      rows = `
        <div class="legend-row"><span class="legend-sw" style="background:var(--cheap)"></span>≤ ${fmtPrice(st.p33)} ${u}</div>
        <div class="legend-row"><span class="legend-sw" style="background:var(--mid)"></span>${fmtPrice(st.p33)} – ${fmtPrice(st.p66)}</div>
        <div class="legend-row"><span class="legend-sw" style="background:var(--exp)"></span>&gt; ${fmtPrice(st.p66)} ${u}</div>
        <div class="legend-sub">Tercios de precio en España</div>`;
    } else {
      rows = `
        <div class="legend-row"><span class="legend-sw" style="background:var(--cheap)"></span>Más baratas</div>
        <div class="legend-row"><span class="legend-sw" style="background:var(--mid)"></span>Precio medio</div>
        <div class="legend-row"><span class="legend-sw" style="background:var(--exp)"></span>Más caras</div>
        <div class="legend-sub">Relativo a su provincia</div>`;
    }
    legend.update(`<div class="legend-title">${esc(state.fuel.label)} ${esc(state.fuel.sub)}</div>${rows}`);
  }

  function updateNationalStats() {
    const st = state.stats.nat;
    const u = state.fuel.unit;
    $('#statAvg').textContent = st.n ? `${fmtPrice(st.avg)} ${u}` : '–';
    $('#statRange').textContent = st.n ? `${fmtPrice(st.min)} / ${fmtPrice(st.max)}` : '–';
  }

  function updateList() {
    if (!map || !state.stats) return;
    const key = state.fuel.key;
    const b = map.getBounds();
    const s0 = b.getSouth(), n0 = b.getNorth(), w0 = b.getWest(), e0 = b.getEast();
    const inView = [];
    let sum = 0;
    for (const s of state.visible) {
      if (s.lat >= s0 && s.lat <= n0 && s.lng >= w0 && s.lng <= e0) {
        inView.push(s);
        sum += s.prices[key];
      }
    }
    $('#statArea').textContent = inView.length
      ? `${fmtInt(inView.length)} · ${fmtPrice(sum / inView.length)}`
      : '0';

    inView.sort((a, c) => a.prices[key] - c.prices[key] || a.rotulo.localeCompare(c.rotulo));
    const top = inView.slice(0, 10);
    const ol = $('#topList');
    if (!top.length) {
      ol.innerHTML = `<li class="empty">No hay gasolineras con ${esc(state.fuel.label)} ${esc(state.fuel.sub)} en esta zona${state.filter || state.brand ? ' con los filtros actuales' : ''}. Mueve o aleja el mapa.</li>`;
      return;
    }
    ol.innerHTML = top.map((s, i) => {
      const p = s.prices[key];
      const m = state.markers.get(s.id);
      const cls = CLASS_NAMES[m ? m._cls : 1];
      const dist = state.user ? ` · ${fmtKm(haversineKm(state.user, s))}` : '';
      return `<li><button class="item" type="button" data-id="${esc(s.id)}">
          <span class="rank">${i + 1}</span>
          <span class="info"><b>${esc(s.rotulo)}</b><span>${esc(s.dir)} · ${esc(s.loc)}${dist}</span></span>
          <span class="price ${cls}">${fmtPrice(p)}<small>${state.fuel.unit}</small></span>
        </button></li>`;
    }).join('');
  }

  function popupHtml(s) {
    const key = state.fuel.key;
    const p = s.prices[key];
    const m = state.markers.get(s.id);
    const cls = CLASS_NAMES[m ? m._cls : 1];
    const keys = Object.keys(s.prices).sort((a, b) => {
      const ia = FUEL_ORDER.indexOf(a), ib = FUEL_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    const rows = keys.map(k => {
      const label = FUEL_LABELS[k] || k.replace(/^Precio /, '');
      const unit = KG_RE.test(k) ? '€/kg' : '€/l';
      return `<tr class="${k === key ? 'sel' : ''}"><th>${esc(label)}</th><td>${fmtPrice(s.prices[k])} <span class="unit">${unit}</span></td></tr>`;
    }).join('');
    const hours = s.horario
      ? s.horario.split(';').map(h => `<span>${esc(h.trim())}</span>`).join('')
      : '<span>No indicado</span>';
    const dist = state.user ? `<div class="pop-dist">A ${fmtKm(haversineKm(state.user, s))} en línea recta</div>` : '';
    const margen = s.margen === 'D' ? 'Margen derecho' : s.margen === 'I' ? 'Margen izquierdo' : '';
    const venta = s.venta === 'R' ? 'Venta restringida' : 'Venta al público';
    const gmaps = `https://www.google.com/maps/dir/?api=1&destination=${s.lat.toFixed(6)},${s.lng.toFixed(6)}`;
    let routeMapsBtn = '';
    if (state.route.from && state.route.to) {
      const rUrl = `https://www.google.com/maps/dir/?api=1&origin=${state.route.from.lat.toFixed(5)},${state.route.from.lng.toFixed(5)}&destination=${state.route.to.lat.toFixed(5)},${state.route.to.lng.toFixed(5)}&waypoints=${s.lat.toFixed(5)},${s.lng.toFixed(5)}`;
      routeMapsBtn = `<a class="btn btn-outline btn-xs" href="${rUrl}" target="_blank" rel="noopener">Parada en Maps ↗</a>`;
    }
    const brandLine = s.brand && s.brand !== OTHER_BRAND && norm(s.brand) !== norm(s.rotulo) ? s.brand : '';
    const clockSvg = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
    return `<div class="pop">
      <div class="pop-head">
        <div>
          <p class="pop-title">${esc(s.rotulo)}</p>
          ${brandLine ? `<span class="pop-brand">${esc(brandLine)}</span>` : ''}
        </div>
        ${p > 0 ? `<div class="pop-price c-${cls}">${fmtPrice(p)}<small>${state.fuel.unit} · ${esc(state.fuel.label)}</small></div>` : ''}
      </div>
      ${dist}
      <div class="pop-addr">${esc(s.dir)}<br>${esc(s.cp)} ${esc(s.loc)}${s.loc && norm(s.loc) !== norm(s.mun) ? ` (${esc(s.mun)})` : ''} · ${esc(s.provName)}</div>
      <div class="pop-hours">${clockSvg}<div>${hours}</div></div>
      <table aria-label="Precios de la estación">${rows}</table>
      <div class="pop-actions">
        <div class="pop-btns">
          <button type="button" class="btn btn-outline btn-xs" data-compare-id="${esc(s.id)}">¿Compensa?</button>
          ${routeMapsBtn}
          <a class="btn btn-primary btn-xs" href="${gmaps}" target="_blank" rel="noopener">Cómo llegar ↗</a>
        </div>
        <span class="pop-meta">${[margen, venta].filter(Boolean).join(' · ')}</span>
      </div>
    </div>`;
  }

  function focusStation(s) {
    const m = state.markers.get(s.id);
    if (!m) return;
    if (renderBusy) { pendingFocus = s; return; }
    if (!cluster.hasLayer(m)) {
      toast('Esa estación no está visible con los filtros actuales');
      return;
    }
    const target = L.latLng(s.lat, s.lng);
    const open = () => cluster.zoomToShowLayer(m, () => m.openPopup());
    const zoom = Math.max(map.getZoom(), 15);
    if (map.getZoom() >= 15 && map.getBounds().pad(-0.15).contains(target)) {
      open();
    } else {
      map.once('moveend', () => setTimeout(open, 60));
      map.flyTo(target, zoom, { duration: 0.85 });
    }
  }

  // ---------------------------------------------------------------- OSRM (Rutas y distancias reales por carretera)
  async function fetchOSRM(a, b) {
    const key = `${a.lat.toFixed(4)},${a.lng.toFixed(4)};${b.lat.toFixed(4)},${b.lng.toFixed(4)}`;
    if (state.route.cache.has(key)) return state.route.cache.get(key);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const url = `${OSRM_ROUTE_URL}${a.lng.toFixed(5)},${a.lat.toFixed(5)};${b.lng.toFixed(5)},${b.lat.toFixed(5)}?overview=full&geometries=geojson`;
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
      const json = await res.json();
      if (!json.routes || !json.routes.length) throw new Error('Sin ruta por carretera');
      const r = json.routes[0];
      const fullCoords = r.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
      const data = buildRouteGeometry(fullCoords, r.distance / 1000, r.duration / 60, false);
      state.route.cache.set(key, data);
      return data;
    } catch (err) {
      console.warn('[osrm] Fallback a estimación:', err);
      const steps = 20;
      const pts = [];
      for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        pts.push([a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f]);
      }
      const km = haversineKm(a, b) * ROAD_FACTOR;
      return buildRouteGeometry(pts, km, (km / 75) * 60, true);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Calcula en paralelo (OSRM Table API) la distancia real por carretera IDA y VUELTA
   * desde `origin` hasta un array de destinos `points` (máx ~35 puntos por consulta).
   * Devuelve [{ oneWayKm, backKm, roundTripKm, oneWayMin, backMin, approx }, ...]
   */
  async function fetchRoadMatrix(origin, points) {
    const fallback = () => points.map(pt => {
      const d = haversineKm(origin, pt) * ROAD_FACTOR;
      return { oneWayKm: d, backKm: d, roundTripKm: d * 2, oneWayMin: (d / 55) * 60, backMin: (d / 55) * 60, approx: true };
    });
    if (!points.length) return [];
    const coords = [`${origin.lng.toFixed(5)},${origin.lat.toFixed(5)}`, ...points.map(p => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`)].join(';');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const [resOut, resBack] = await Promise.all([
        fetch(`${OSRM_TABLE_URL}${coords}?sources=0&annotations=distance,duration`, { signal: ctrl.signal }),
        fetch(`${OSRM_TABLE_URL}${coords}?destinations=0&annotations=distance,duration`, { signal: ctrl.signal }),
      ]);
      if (!resOut.ok || !resBack.ok) throw new Error('OSRM table HTTP error');
      const [outJson, backJson] = await Promise.all([resOut.json(), resBack.json()]);
      if (outJson.code !== 'Ok' || backJson.code !== 'Ok') throw new Error('OSRM table invalid');

      const outD = outJson.distances[0];   // [0, d1, d2, ...]
      const outT = outJson.durations[0];
      return points.map((pt, idx) => {
        const i = idx + 1;
        const dOut = outD[i];
        const dBack = backJson.distances[i]?.[0];
        const tOut = outT[i];
        const tBack = backJson.durations[i]?.[0];
        if (!Number.isFinite(dOut) || dOut === null) {
          const est = haversineKm(origin, pt) * ROAD_FACTOR;
          return { oneWayKm: est, backKm: est, roundTripKm: est * 2, oneWayMin: (est / 55) * 60, backMin: (est / 55) * 60, approx: true };
        }
        const oneWayKm = dOut / 1000;
        const backKm = Number.isFinite(dBack) && dBack !== null ? dBack / 1000 : oneWayKm;
        const oneWayMin = Number.isFinite(tOut) ? tOut / 60 : (oneWayKm / 55) * 60;
        const backMin = Number.isFinite(tBack) ? tBack / 60 : oneWayMin;
        return { oneWayKm, backKm, roundTripKm: oneWayKm + backKm, oneWayMin, backMin, approx: false };
      });
    } catch (err) {
      console.warn('[osrm-table] Fallback a estimación:', err);
      return fallback();
    } finally {
      clearTimeout(timer);
    }
  }

  function clearDetourLine() {
    detourLayer.clearLayers();
    $('#btnClearDetourLine').hidden = true;
  }

  async function drawDetourPath(fromPt, toStation) {
    detourLayer.clearLayers();
    const rd = await fetchOSRM(fromPt, toStation);
    L.polyline(rd.fullCoords, { color: '#ffffff', weight: 7, opacity: 0.9, interactive: false }).addTo(detourLayer);
    L.polyline(rd.fullCoords, {
      color: '#0f766e', weight: 4, opacity: 0.92,
      dashArray: rd.approx ? '6 6' : null, interactive: false,
    }).addTo(detourLayer);
    L.circleMarker([fromPt.lat, fromPt.lng], {
      radius: 6, color: '#fff', weight: 2, fillColor: '#2563eb', fillOpacity: 1, interactive: false,
    }).addTo(detourLayer);
    $('#btnClearDetourLine').hidden = false;
    return rd;
  }

  // ---------------------------------------------------------------- Geolocalización
  function requestGeo(onSuccess, onDone) {
    if (!('geolocation' in navigator)) {
      toast('Tu navegador no permite la geolocalización');
      onDone && onDone();
      return;
    }
    navigator.geolocation.getCurrentPosition((pos) => {
      state.user = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      onSuccess(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      onDone && onDone();
    }, (err) => {
      const msg = err.code === 1 ? 'Permiso de ubicación denegado. Actívalo en el navegador.'
        : err.code === 3 ? 'No se pudo obtener tu ubicación a tiempo.'
          : 'No se pudo obtener tu ubicación.';
      toast(msg, 4500);
      onDone && onDone();
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }

  function locateUser() {
    const btn = $('#btnNear');
    btn.disabled = true;
    btn.querySelector('span').textContent = 'Ubicando…';
    requestGeo(
      (lat, lng, acc) => showUserArea(lat, lng, acc),
      () => { btn.disabled = false; btn.querySelector('span').textContent = 'Cerca de mí'; }
    );
  }

  function showUserArea(lat, lng, accuracy) {
    state.user = { lat, lng };
    userLayer.clearLayers();
    const radius = state.radiusKm * 1000;
    const circle = L.circle([lat, lng], {
      radius, color: '#2563eb', weight: 2, fillColor: '#3b82f6', fillOpacity: 0.06, dashArray: '6 6', interactive: false,
    }).addTo(userLayer);
    L.marker([lat, lng], {
      icon: L.divIcon({ className: '', html: '<div class="user-dot"></div>', iconSize: [18, 18] }),
      zIndexOffset: 10000,
      keyboard: false,
      title: 'Tu ubicación',
    }).addTo(userLayer).bindTooltip(accuracy ? `Tu ubicación (±${Math.round(accuracy)} m)` : 'Tu ubicación');
    map.fitBounds(circle.getBounds(), { padding: [20, 20] });
    if (locateBtn) locateBtn.classList.add('active');

    const key = state.fuel.key;
    const near = state.visible.filter(s => haversineKm(state.user, s) <= state.radiusKm);
    if (near.length) {
      near.sort((a, b) => a.prices[key] - b.prices[key]);
      const best = near[0];
      toast(`${near.length} gasolineras a menos de ${state.radiusKm} km. Más barata: ${best.rotulo} (${fmtPrice(best.prices[key])} ${state.fuel.unit})`, 5500);
    } else {
      toast(`No hay gasolineras con ${state.fuel.label} ${state.fuel.sub} a menos de ${state.radiusKm} km`, 4500);
    }
  }

  // ---------------------------------------------------------------- Búsqueda (Explorar + Pickers)
  let sgItems = [], sgActive = -1;
  const TYPE_LABEL = { prov: 'Provincia', mun: 'Municipio', cp: 'C.P.', station: 'Estación', text: 'Texto' };

  function searchPlaces(qRaw, maxProv = 3, maxMun = 6, maxCp = 6) {
    const q = norm(qRaw);
    if (q.length < 2 || !state.places) return [];
    const rank = (arr, max) => arr
      .filter(x => x.nk.includes(q))
      .sort((a, b) => (b.nk.startsWith(q) - a.nk.startsWith(q)) || b.n - a.n)
      .slice(0, max);
    const out = [];
    if (/^\d+$/.test(q)) {
      out.push(...state.places.cps.filter(c => c.key.startsWith(q)).sort((a, b) => a.key.localeCompare(b.key)).slice(0, maxCp));
    } else {
      out.push(...rank(state.places.muns, maxMun));
      out.push(...rank(state.places.provs, maxProv));
    }
    return out;
  }

  function buildSuggestions(qRaw) {
    const q = norm(qRaw);
    if (q.length < 2 || !state.places) return [];
    const out = searchPlaces(qRaw, 3, 6, 6);
    const tokens = q.split(/\s+/).filter(Boolean);
    const key = state.fuel.key;
    const st = [];
    for (const s of state.stations) {
      if (!(s.prices[key] > 0)) continue;
      if (state.brand && s.brand !== state.brand) continue;
      if (tokens.every(t => s.search.includes(t))) {
        st.push(s);
        if (st.length >= 200) break;
      }
    }
    const rotMatch = (s) => norm(s.rotulo).includes(q) ? 0 : 1;
    st.sort((a, b) => rotMatch(a) - rotMatch(b) || a.prices[key] - b.prices[key]);
    out.push(...st.slice(0, 5).map(s => ({ type: 'station', key: s.id, label: s.rotulo, sub: `${s.dir}, ${s.loc}`, s })));
    return out;
  }

  function renderSuggestions(items, q) {
    const ul = $('#suggestions');
    sgActive = -1;
    if (!q || norm(q).length < 2) { closeSuggestions(); return; }
    const all = [...items, { type: 'text', label: `Buscar «${q}» en todas las estaciones`, q }];
    sgItems = all;
    ul.innerHTML = all.map((it, i) => {
      const n = it.type === 'station'
        ? `<span class="sg-n">${fmtPrice(it.s.prices[state.fuel.key])} €</span>`
        : it.n ? `<span class="sg-n">${fmtInt(it.n)}</span>` : '';
      return `<li role="option" id="sg-${i}" data-i="${i}"><span class="sg-type">${TYPE_LABEL[it.type]}</span>
        <span class="sg-main">${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>${n}</li>`;
    }).join('');
    ul.hidden = false;
    $('#searchInput').setAttribute('aria-expanded', 'true');
  }

  function closeSuggestions() {
    $('#suggestions').hidden = true;
    $('#searchInput').setAttribute('aria-expanded', 'false');
    sgActive = -1;
  }

  function setActiveSuggestion(i) {
    const lis = $('#suggestions').querySelectorAll('li[data-i]');
    if (!lis.length) return;
    sgActive = (i + lis.length) % lis.length;
    lis.forEach((li, k) => li.classList.toggle('active', k === sgActive));
    lis[sgActive].scrollIntoView({ block: 'nearest' });
    $('#searchInput').setAttribute('aria-activedescendant', `sg-${sgActive}`);
  }

  function chooseSuggestion(it) {
    closeSuggestions();
    const input = $('#searchInput');
    if (it.type === 'station') {
      input.value = it.label;
      if (state.filter) setFilter(null);
      focusStation(it.s);
      return;
    }
    if (it.type === 'prov') {
      input.value = it.label;
      setFilter({ label: `Provincia: ${it.label}`, test: (s) => s.provKey === it.key, slug: it.slug });
    } else if (it.type === 'mun') {
      input.value = it.label;
      setFilter({ label: `Municipio: ${it.label} (${it.sub})`, test: (s) => s.munKey === it.key });
    } else if (it.type === 'cp') {
      input.value = it.label;
      setFilter({ label: `Código postal: ${it.label}`, test: (s) => s.cp === it.key });
    } else {
      applyTextFilter(it.q);
    }
  }

  function applyTextFilter(q) {
    const tokens = norm(q).split(/\s+/).filter(Boolean);
    if (!tokens.length) { setFilter(null); return; }
    setFilter({ label: `Texto: «${q.trim()}»`, test: (s) => tokens.every(t => s.search.includes(t)) });
  }

  function setFilter(f) {
    state.filter = f;
    const box = $('#activeFilter');
    if (f) {
      box.innerHTML = `<span>Filtro: ${esc(f.label)}</span><button type="button" title="Quitar filtro">Quitar ✕</button>`;
      box.hidden = false;
      applyFilters({ fit: true });
    } else {
      box.hidden = true;
      box.innerHTML = '';
      applyFilters();
    }
    $('#searchClear').hidden = !($('#searchInput').value || f);
  }

  function attachPlacePicker(inputSel, listSel, onSelect) {
    const input = $(inputSel);
    const ul = $(listSel);
    let items = [];
    const close = () => { ul.hidden = true; };
    const show = debounce(() => {
      const q = input.value.trim();
      if (norm(q).length < 2) { close(); return; }
      items = searchPlaces(q, 3, 7, 5);
      if (!items.length) { close(); return; }
      ul.innerHTML = items.map((it, i) => `
        <li data-i="${i}">
          <span class="sg-type">${TYPE_LABEL[it.type]}</span>
          <span class="sg-main">${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>
        </li>`).join('');
      ul.hidden = false;
    }, 120);

    input.addEventListener('input', () => { onSelect(null); show(); });
    input.addEventListener('focus', () => { if (input.value.trim().length >= 2) show(); });
    input.addEventListener('blur', () => setTimeout(close, 160));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
      if (e.key === 'Enter' && !ul.hidden && items.length) {
        e.preventDefault();
        const it = items[0];
        input.value = it.sub ? `${it.label} (${it.sub})` : it.label;
        onSelect({ lat: it.lat, lng: it.lng, label: it.label });
        close();
      }
    });
    ul.addEventListener('mousedown', (e) => {
      const li = e.target.closest('li[data-i]');
      if (!li) return;
      e.preventDefault();
      const it = items[Number(li.dataset.i)];
      input.value = it.sub ? `${it.label} (${it.sub})` : it.label;
      onSelect({ lat: it.lat, lng: it.lng, label: it.label });
      close();
    });
  }

  async function resolvePlace(text, cachedPoint) {
    if (cachedPoint && Number.isFinite(cachedPoint.lat)) return cachedPoint;
    const q = (text || '').trim();
    if (!q) return null;
    const local = searchPlaces(q, 3, 5, 3);
    if (local.length) {
      const nq = norm(q);
      const exact = local.find(x => norm(x.label) === nq || norm(`${x.label} (${x.sub || ''})`) === nq) || local[0];
      return { lat: exact.lat, lng: exact.lng, label: exact.label };
    }
    try {
      const res = await fetch(NOMINATIM_URL + encodeURIComponent(q));
      if (res.ok) {
        const arr = await res.json();
        if (arr && arr[0]) return { lat: parseFloat(arr[0].lat), lng: parseFloat(arr[0].lon), label: q };
      }
    } catch { /* sin red */ }
    return null;
  }

  // ---------------------------------------------------------------- SELECTOR DE COCHE (WLTP)
  let carTypeFilter = 'all';
  let carBrandFilter = '';

  function initCarBrandOptions() {
    const sel = $('#carBrandFilter');
    if (!sel) return;
    const brands = [...new Set(CAR_MODELS.filter(c => c.brand !== 'Genérico').map(c => c.brand))]
      .sort((a, b) => a.localeCompare(b, 'es'));
    sel.innerHTML = '<option value="">Todas las marcas</option>' +
      brands.map(b => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
  }

  function updateCarUI() {
    const banner = $('#calcCarBanner');
    const lbl = banner.querySelector('.car-model-label');
    const sub = banner.querySelector('.car-model-sub');
    const btn = banner.querySelector('[data-open-car-modal]');
    const inline = $('.car-model-inline');
    const consStr = state.cons.toFixed(1).replace('.', ',');
    if (state.carModel) {
      banner.classList.add('selected');
      lbl.textContent = state.carModel.name;
      sub.textContent = `${state.carModel.motor} · ${consStr} L/100 km WLTP`;
      if (btn) btn.textContent = 'Cambiar';
      if (inline) inline.textContent = `${state.carModel.name} · ${consStr} L/100 km WLTP`;
    } else {
      banner.classList.remove('selected');
      lbl.textContent = `Consumo manual (${consStr} L/100 km)`;
      sub.textContent = '¿No sabes cuánto gasta? Elige tu coche';
      if (btn) btn.textContent = 'Elegir coche';
      if (inline) inline.textContent = `Consumo manual · ${consStr} L/100 km`;
    }
  }

  function renderCarList() {
    const q = norm($('#carSearch').value);
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const list = CAR_MODELS.filter(c => {
      if (carTypeFilter !== 'all' && c.type !== carTypeFilter) return false;
      if (carBrandFilter && c.brand !== carBrandFilter) return false;
      if (!tokens.length) return true;
      const hay = norm(`${c.brand} ${c.name} ${c.motor} ${c.type}`);
      return tokens.every(t => hay.includes(t));
    });
    const countEl = $('#carCount');
    if (countEl) countEl.textContent = `${list.length} de ${CAR_MODELS.length} modelos`;

    const box = $('#carList');
    if (!list.length) {
      box.innerHTML = '<p class="muted small" style="padding:18px;text-align:center">No encontramos ese modelo. Prueba otra búsqueda o elige un perfil en «Por tipo».</p>';
      return;
    }
    const tagCls = (t) => t === 'Híbrido' ? 't-hev' : t === 'GLP' ? 't-glp' : t === 'Diésel' ? 't-die' : '';
    box.innerHTML = list.map(c => {
      const sel = state.carModel && state.carModel.id === c.id ? 'selected' : '';
      return `<button type="button" class="car-option ${sel}" data-car-id="${esc(c.id)}">
        <span class="car-option-main">
          <span class="car-option-top"><b>${esc(c.name)}</b><span class="car-tag ${tagCls(c.type)}">${esc(c.type)}</span></span>
          <small>${esc(c.motor)} · Depósito ~${c.tank} L</small>
        </span>
        <span class="car-option-val">
          <strong>${c.cons.toFixed(1).replace('.', ',')} L</strong>
          <small>WLTP / 100 km</small>
        </span>
      </button>`;
    }).join('');
  }

  function openCarModal() {
    $('#carModal').hidden = false;
    $('#carSearch').value = '';
    carBrandFilter = '';
    if ($('#carBrandFilter')) $('#carBrandFilter').value = '';
    renderCarList();
    setTimeout(() => $('#carSearch').focus(), 40);
  }
  function closeCarModal() { $('#carModal').hidden = true; }

  function selectCarModel(car) {
    state.carModel = car;
    const applyTank = $('#carApplyTank').checked;
    syncVehicleInputs(applyTank ? car.tank : NaN, car.cons, { keepCar: true });
    closeCarModal();
    toast(`${car.name}: consumo homologado ${car.cons.toFixed(1).replace('.', ',')} L/100 km aplicado`, 3500);
  }

  function refreshCalcPricesForFuel() {
    if (!state.stats?.nat.n) return;
    const key = state.fuel.key;
    if (state.calcStations === 'national') {
      $('#calcPriceA').value = state.stats.nat.avg.toFixed(3);
      $('#calcNameA').textContent = `Media nacional (${state.fuel.label})`;
      $('#calcPriceB').value = state.stats.nat.p33.toFixed(3);
      $('#calcNameB').textContent = `Estación barata (${state.fuel.label})`;
      updateCalcVerdict();
    } else if (state.calcStations && typeof state.calcStations === 'object') {
      const { a, b } = state.calcStations;
      if (a && a.prices[key] > 0) $('#calcPriceA').value = a.prices[key].toFixed(3);
      else $('#calcPriceA').value = state.stats.nat.avg.toFixed(3);
      if (b && b.prices[key] > 0) $('#calcPriceB').value = b.prices[key].toFixed(3);
      updateCalcVerdict();
    }
  }

  // ---------------------------------------------------------------- SECCIÓN 2: ¿COMPENSA? (Distancia REAL por carretera)
  function updateCalcVerdict() {
    const pA = parseNum($('#calcPriceA').value);
    const pB = parseNum($('#calcPriceB').value);
    const kmInput = parseNum($('#calcKm').value);
    const liters = parseNum($('#calcLiters').value);
    const cons = parseNum($('#calcCons').value);
    const roundTrip = $('#calcRoundTrip').checked;
    const wear = $('#calcWear').checked;
    const box = $('#calcVerdict');

    if (!(pA > 0 && pB > 0 && kmInput >= 0 && liters > 0 && cons > 0)) {
      box.className = 'verdict';
      box.innerHTML = '<p class="muted small" style="margin:0">Introduce valores válidos para calcular el ahorro neto.</p>';
      return;
    }

    // Si tenemos la distancia exacta por carretera de ida y vuelta desde OSRM, úsala
    const road = state.calcRoad;
    const totalKm = roundTrip
      ? (road ? road.roundTripKm : kmInput * 2)
      : (road ? road.oneWayKm : kmInput);

    const extraLiters = (totalKm * cons) / 100;
    const fuelCost = extraLiters * pB;
    const wearCost = wear ? totalKm * WEAR_EUR_KM : 0;
    const detourCost = fuelCost + wearCost;
    const grossSavings = (pA - pB) * liters;
    const net = grossSavings - detourCost;

    const diff = pA - pB;
    const minLiters = diff > 0.0001 ? Math.ceil(detourCost / diff) : Infinity;
    const costPerKm = (cons / 100) * pB + (wear ? WEAR_EUR_KM : 0);
    const maxKm = diff > 0.0001 && costPerKm > 0 ? (grossSavings / costPerKm) / (roundTrip ? 2 : 1) : 0;

    let cls = 'tie', badge = 'Casi empate', headline = fmtEur(Math.abs(net)), sub = '';
    const kmLabel = `${totalKm.toFixed(1).replace('.', ',')} km${road && !road.approx ? ' reales por carretera' : ''}`;
    if (net >= 0.30) {
      cls = 'yes';
      badge = 'Sí te compensa desviarte';
      headline = `Ahorras ${fmtEur(net)}`;
      sub = `Llenar ${liters} L compensa incluso descontando el combustible del desvío (${kmLabel}).`;
    } else if (net <= -0.30) {
      cls = 'no';
      badge = 'No te compensa';
      headline = `Pierdes ${fmtEur(Math.abs(net))}`;
      sub = diff <= 0
        ? 'La estación con desvío no es más barata que la cercana.'
        : `El viaje (${kmLabel}) cuesta más que el ahorro en el surtidor.`;
    } else {
      headline = net >= 0 ? `+${fmtEur(net)}` : `-${fmtEur(Math.abs(net))}`;
      sub = `Diferencia mínima en ${kmLabel}; elige la estación que te resulte más cómoda.`;
    }

    const roadPill = road
      ? `<span class="badge ${road.approx ? 'warn' : 'blue'}">${road.approx ? 'Estimada' : 'Por carretera'}</span>`
      : '';

    box.className = `verdict ${cls}`;
    box.innerHTML = `
      <div class="verdict-head"><span class="verdict-badge">${badge}</span>${roadPill}</div>
      <div class="verdict-big">${headline}</div>
      <p class="verdict-sub">${sub}</p>
      <div class="verdict-grid">
        <div class="verdict-cell"><span>Ahorro en surtidor</span><strong>${grossSavings >= 0 ? '+' : ''}${fmtEur(grossSavings)}</strong></div>
        <div class="verdict-cell"><span>Coste del desvío</span><strong>-${fmtEur(detourCost)} <small class="muted">(${extraLiters.toFixed(2).replace('.', ',')} L)</small></strong></div>
        <div class="verdict-cell"><span>Mínimo rentable</span><strong>${Number.isFinite(minLiters) ? `Desde ${minLiters} L` : 'Nunca'}</strong></div>
        <div class="verdict-cell"><span>Máx. desvío rentable</span><strong>${maxKm > 0 ? `Hasta ${maxKm.toFixed(1).replace('.', ',')} km` : '0 km'}</strong></div>
      </div>`;
  }

  /** Precarga la calculadora desde un popup usando DISTANCIA REAL POR CARRETERA (OSRM). */
  async function openCompareWithStation(stB) {
    const key = state.fuel.key;
    const pB = stB.prices[key];
    if (!(pB > 0)) return;
    const refPt = state.user || map.getCenter();

    let nearest = null, nearestDist = Infinity;
    for (const s of state.stations) {
      if (s.id === stB.id || !(s.prices[key] > 0)) continue;
      const d = haversineKm(refPt, s);
      if (d < nearestDist) { nearestDist = d; nearest = s; }
    }
    const pA = nearest ? nearest.prices[key] : (state.stats?.nat.avg || pB + 0.12);

    state.calcStations = { a: nearest, b: stB };
    $('#calcPriceA').value = pA.toFixed(3);
    $('#calcNameA').textContent = nearest ? `${nearest.rotulo} (${nearest.loc})` : 'Media nacional';
    $('#calcPriceB').value = pB.toFixed(3);
    $('#calcNameB').textContent = `${stB.rotulo} (${stB.loc})`;
    $('#calcRoadBadge').className = 'tiny road-tag';
    $('#calcRoadBadge').textContent = 'Calculando ruta por carretera…';
    document.querySelector('input[name="calcMode"][value="compare"]').checked = true;
    toggleCalcMode('compare');
    switchTab('calc');

    // Calcula ida y vuelta reales por carretera + dibuja el trazado
    const [matrix, pathData] = await Promise.all([
      fetchRoadMatrix(refPt, [stB]),
      drawDetourPath(refPt, stB),
    ]);
    const road = matrix[0];
    // Si la distancia real es 0 (estamos justo en la estación), dejamos mínimo 0.1 km
    const oneWay = Math.max(0.1, Number(road.oneWayKm.toFixed(1)));
    const back = Math.max(0.1, Number(road.backKm.toFixed(1)));
    state.calcRoad = {
      oneWayKm: oneWay,
      backKm: back,
      roundTripKm: Number((oneWay + back).toFixed(1)),
      oneWayMin: road.oneWayMin,
      approx: road.approx && pathData.approx,
    };
    $('#calcKm').value = oneWay.toFixed(1);
    $('#calcRoadBadge').className = 'tiny road-tag';
    $('#calcRoadBadge').textContent = state.calcRoad.approx
      ? `Estimado: ~${fmtKm(oneWay)} ida`
      : `Por carretera: ${fmtKm(oneWay)} ida · ${fmtKm(back)} vuelta (${fmtDur(road.oneWayMin)})`;
    updateCalcVerdict();
  }

  function toggleCalcMode(mode) {
    $('#calcCompareView').hidden = mode !== 'compare';
    $('#calcBestView').hidden = mode !== 'best';
  }

  /** Ranking de coste real total usando DISTANCIAS REALES POR CARRETERA (OSRM Table + caché instantánea). */
  let bestReqId = 0;

  /**
   * Selecciona hasta `maxCount` (85) candidatas garantizando cobertura óptima para
   * cualquier combinación de litros y consumo (capas de Pareto distancia/precio +
   * coste estimado actual + más cercanas + más baratas).
   */
  function selectBestCandidates(inRadius, liters, cons, wear, maxCount = 85) {
    if (inRadius.length <= maxCount) return inRadius;
    const chosen = new Map();
    const add = (item) => {
      if (chosen.size < maxCount && !chosen.has(item.s.id)) chosen.set(item.s.id, item);
    };

    // 1. Capas de Pareto (niveles 1..5) sobre (distancia creciente, precio mínimo)
    //    Cubre el óptimo matemático para TODOS los valores posibles de litros/consumo
    let remaining = [...inRadius].sort((a, b) => a.dStraight - b.dStraight || a.p - b.p);
    for (let layer = 0; layer < 5 && remaining.length && chosen.size < maxCount; layer++) {
      let minP = Infinity;
      const next = [];
      for (const c of remaining) {
        if (c.p < minP) {
          add(c);
          minP = c.p;
        } else {
          next.push(c);
        }
      }
      remaining = next;
    }

    // 2. Top por coste estimado actual (litros + viaje estimado)
    const estCost = (c) => {
      const roadRT = c.dStraight * 2 * ROAD_FACTOR;
      return liters * c.p + (roadRT * cons / 100) * c.p + (wear ? roadRT * WEAR_EUR_KM : 0);
    };
    for (const c of [...inRadius].sort((a, b) => estCost(a) - estCost(b)).slice(0, 30)) add(c);

    // 3. Más cercanas y más baratas
    for (const c of [...inRadius].sort((a, b) => a.dStraight - b.dStraight).slice(0, 20)) add(c);
    for (const c of [...inRadius].sort((a, b) => a.p - b.p).slice(0, 20)) add(c);

    return [...chosen.values()];
  }

  async function computeBestRealStations({ fit = true } = {}) {
    if (!state.stations.length) return;
    let origin = state.bestOrigin;
    if (!origin) {
      const txt = $('#bestOrigin').value.trim();
      if (txt) origin = await resolvePlace(txt, null);
      else if (state.bestLastOrigin) origin = state.bestLastOrigin;
      else if (state.user) origin = { ...state.user, label: 'Tu ubicación' };
      else {
        const c = map.getCenter();
        origin = { lat: c.lat, lng: c.lng, label: 'Centro del mapa' };
      }
      state.bestOrigin = origin;
    }
    if (!origin) { toast('Indica un municipio, usa tu ubicación o el centro del mapa'); return; }
    state.bestLastOrigin = origin;

    const radius = Number($('#bestRadius').value) || 10;
    const key = state.fuel.key;
    const cacheKey = `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}|${radius}|${key}|${state.brand}`;

    // Si ya tenemos las distancias por carretera cacheadas para este origen/radio/combustible, recalcula en 0 ms
    if (state.bestCache && state.bestCache.key === cacheKey) {
      renderBestRealResults({ fit });
      return;
    }

    // 1. Pre-filtro por radio en línea recta
    const inRadius = [];
    for (const s of state.stations) {
      const p = s.prices[key];
      if (!(p > 0)) continue;
      if (state.brand && s.brand !== state.brand) continue;
      const d = haversineKm(origin, s);
      if (d <= radius) inRadius.push({ s, p, dStraight: d });
    }

    const sum = $('#bestSummary');
    const ol = $('#bestList');
    if (!inRadius.length) {
      state.bestCache = null;
      bestLayer.clearLayers();
      clearDetourLine();
      sum.hidden = true;
      ol.innerHTML = `<li class="empty">No hay gasolineras con ${esc(state.fuel.label)} en un radio de ${radius} km desde ${esc(origin.label)}.</li>`;
      return;
    }

    // 2. Seleccionar hasta 85 candidatas óptimas (5 capas Pareto + coste actual + cercanas + baratas)
    const candidates = selectBestCandidates(inRadius, state.liters, state.cons, $('#bestWear').checked, 85);

    const reqId = ++bestReqId;
    const btn = $('#btnCalcBest');
    btn.disabled = true;
    btn.textContent = 'Midiendo distancias por carretera…';
    let roads;
    try {
      roads = await fetchRoadMatrix(origin, candidates.map(c => c.s));
    } finally {
      if (reqId === bestReqId) {
        btn.disabled = false;
        btn.textContent = 'Calcular mejor opción por carretera';
      }
    }
    if (reqId !== bestReqId) return; // llegó una petición más reciente

    state.bestCache = {
      key: cacheKey,
      origin,
      radius,
      totalInRadius: inRadius.length,
      candidates,
      roads,
      anyReal: roads.some(r => !r.approx),
    };
    renderBestRealResults({ fit });
  }

  /** Recalcula al instante (0 ms) el ranking y los pines del mapa al cambiar consumo, litros o desgaste. */
  function renderBestRealResults({ fit = false } = {}) {
    const cache = state.bestCache;
    if (!cache) return;

    const { origin, radius, totalInRadius, candidates, roads, anyReal } = cache;
    const liters = state.liters;
    const cons = state.cons;
    const wear = $('#bestWear').checked;

    const list = [];
    let closest = null;
    candidates.forEach((c, i) => {
      const r = roads[i];
      const fuelExtra = (r.roundTripKm * cons / 100) * c.p;
      const wearExtra = wear ? r.roundTripKm * WEAR_EUR_KM : 0;
      const totalCost = liters * c.p + fuelExtra + wearExtra;
      const item = {
        s: c.s, p: c.p,
        oneWayKm: r.oneWayKm,
        roundTripKm: r.roundTripKm,
        oneWayMin: r.oneWayMin,
        approx: r.approx,
        detourCost: fuelExtra + wearExtra,
        totalCost,
      };
      list.push(item);
      if (!closest || r.oneWayKm < closest.oneWayKm) closest = item;
    });

    list.sort((a, b) => a.totalCost - b.totalCost);
    const winner = list[0];
    const saveVsClosest = closest ? closest.totalCost - winner.totalCost : 0;

    // Actualizar mapa (punto de partida, radio y Top 5 más rentables en vivo)
    bestLayer.clearLayers();
    const circle = L.circle([origin.lat, origin.lng], {
      radius: radius * 1000, color: '#0f766e', weight: 1.5, fillColor: '#14b8a6', fillOpacity: 0.05, dashArray: '5 6', interactive: false,
    }).addTo(bestLayer);
    L.marker([origin.lat, origin.lng], {
      icon: L.divIcon({ className: '', html: '<div class="rt-end">A</div>', iconSize: [28, 28], iconAnchor: [14, 14] }),
      zIndexOffset: 9000,
    }).addTo(bestLayer).bindTooltip(`Origen: ${origin.label}`);

    list.slice(0, 5).forEach((it, i) => {
      const mk = L.marker([it.s.lat, it.s.lng], {
        icon: L.divIcon({
          className: 'st-icon', iconSize: null,
          html: `<div class="rt-stop"><b>${i + 1}</b>${fmtEur(it.totalCost)}</div>`,
        }),
        zIndexOffset: 8200 - i * 10,
      }).addTo(bestLayer);
      mk.on('click', () => {
        drawDetourPath(origin, it.s);
        focusStation(it.s);
      });
    });

    if (fit) map.fitBounds(circle.getBounds(), { padding: [28, 28] });

    const sum = $('#bestSummary');
    const ol = $('#bestList');
    sum.hidden = false;
    sum.innerHTML = `
      <div class="list-title">
        <strong>Mejor opción real (${liters} L · ${cons.toFixed(1).replace('.', ',')} L/100)</strong>
        <span class="badge ${anyReal ? 'blue' : 'warn'}">${anyReal ? 'Por carretera' : 'Estimada'}</span>
      </div>
      <p class="small" style="margin:6px 0 0">
        Desde <strong>${esc(origin.label)}</strong> (${fmtInt(totalInRadius)} en ${radius} km), la más rentable es <strong>${esc(winner.s.rotulo)}</strong> (${fmtEur(winner.totalCost)} totales)${saveVsClosest >= 0.30 ? `, ahorrándote <strong class="c-cheap">${fmtEur(saveVsClosest)}</strong> frente a la más cercana (${esc(closest.s.rotulo)}, ${fmtKm(closest.oneWayKm)}).` : ' — ya es tu opción más rentable.'}
      </p>`;

    ol.innerHTML = list.slice(0, 10).map((it, i) => {
      const mk = state.markers.get(it.s.id);
      const cls = CLASS_NAMES[mk ? mk._cls : 1];
      const save = closest ? closest.totalCost - it.totalCost : 0;
      return `<li><button class="item" type="button" data-id="${esc(it.s.id)}" data-best-item="1">
        <span class="rank">${i + 1}</span>
        <span class="info">
          <b>${esc(it.s.rotulo)}</b>
          <span>${esc(it.s.dir)} · ${esc(it.s.loc)}</span>
          <div class="badges">
            <span class="badge blue">${fmtKm(it.oneWayKm)} carretera · ${fmtDur(it.oneWayMin)}</span>
            <span class="badge">+${fmtEur(it.detourCost)} viaje</span>
            ${save >= 0.30 ? `<span class="badge good">-${fmtEur(save)} vs cercana</span>` : ''}
          </div>
        </span>
        <span class="price ${cls}">${fmtEur(it.totalCost)}<small>${fmtPrice(it.p)} ${state.fuel.unit}</small></span>
      </button></li>`;
    }).join('');
  }

  // ---------------------------------------------------------------- SECCIÓN 3: EN RUTA
  function setPickTarget(target) {
    state.route.pickTarget = state.route.pickTarget === target ? null : target;
    $('#btnRoutePickFrom').classList.toggle('active', state.route.pickTarget === 'from');
    $('#btnRoutePickTo').classList.toggle('active', state.route.pickTarget === 'to');
    map.getContainer().classList.toggle('picking', !!state.route.pickTarget);
    const hint = $('#routePickHint');
    if (state.route.pickTarget) {
      hint.textContent = state.route.pickTarget === 'from'
        ? 'Haz clic en cualquier punto del mapa para fijar el ORIGEN.'
        : 'Haz clic en cualquier punto del mapa para fijar el DESTINO.';
      hint.hidden = false;
    } else {
      hint.hidden = true;
    }
  }

  function handleMapPick(latlng) {
    const label = `${latlng.lat.toFixed(3)}, ${latlng.lng.toFixed(3)}`;
    const pt = { lat: latlng.lat, lng: latlng.lng, label };
    if (state.route.pickTarget === 'from') {
      state.route.from = pt;
      $('#routeFrom').value = `Mapa (${label})`;
    } else if (state.route.pickTarget === 'to') {
      state.route.to = pt;
      $('#routeTo').value = `Mapa (${label})`;
    }
    setPickTarget(null);
    if (state.route.from && state.route.to) calculateRoute();
  }

  function simplifyPolyline(rawCoords) {
    if (rawCoords.length <= 2) return rawCoords;
    const out = [rawCoords[0]];
    let prev = rawCoords[0];
    for (let i = 1; i < rawCoords.length - 1; i++) {
      const cur = rawCoords[i];
      if (haversineKm({ lat: prev[0], lng: prev[1] }, { lat: cur[0], lng: cur[1] }) >= 0.8) {
        out.push(cur);
        prev = cur;
      }
    }
    out.push(rawCoords[rawCoords.length - 1]);
    return out;
  }

  function pointToRoute(lat, lng, coords, cumKm, cosLat) {
    const kLat = 111.195;
    const kLng = 111.195 * cosLat;
    const px = lng * kLng, py = lat * kLat;
    let bestD2 = Infinity;
    let bestKm = 0;
    for (let i = 0; i < coords.length - 1; i++) {
      const ax = coords[i][1] * kLng, ay = coords[i][0] * kLat;
      const bx = coords[i + 1][1] * kLng, by = coords[i + 1][0] * kLat;
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const cx = ax + t * dx, cy = ay + t * dy;
      const d2 = (px - cx) ** 2 + (py - cy) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestKm = cumKm[i] + t * (cumKm[i + 1] - cumKm[i]);
      }
    }
    return { distKm: Math.sqrt(bestD2), kmAlong: bestKm };
  }

  function buildRouteGeometry(fullCoords, totalKm, durationMin, approx) {
    const simp = simplifyPolyline(fullCoords);
    const cumKm = [0];
    for (let i = 1; i < simp.length; i++) {
      cumKm.push(cumKm[i - 1] + haversineKm(
        { lat: simp[i - 1][0], lng: simp[i - 1][1] },
        { lat: simp[i][0], lng: simp[i][1] }
      ));
    }
    const rawTotal = cumKm[cumKm.length - 1] || 1;
    const scale = totalKm / rawTotal;
    const scaledCum = cumKm.map(x => x * scale);
    let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
    for (const [lat, lng] of simp) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
    }
    return {
      fullCoords,
      coords: simp,
      cumKm: scaledCum,
      totalKm,
      durationMin,
      approx,
      bbox: { minLat, maxLat, minLng, maxLng },
      cosLat: Math.cos(((minLat + maxLat) / 2) * Math.PI / 180),
    };
  }

  async function calculateRoute() {
    if (!state.stations.length) { toast('Espera a que terminen de cargar los precios'); return; }
    const btn = $('#btnCalcRoute');
    btn.disabled = true;
    btn.textContent = 'Calculando ruta…';
    try {
      const from = await resolvePlace($('#routeFrom').value, state.route.from);
      const to = await resolvePlace($('#routeTo').value, state.route.to);
      if (!from || !to) { toast('Indica un origen y un destino válidos en España'); return; }
      if (haversineKm(from, to) < 1) { toast('El origen y el destino son prácticamente el mismo punto'); return; }
      state.route.from = from;
      state.route.to = to;
      state.route.data = await fetchOSRM(from, to);
      $('#btnClearRoute').hidden = false;
      $('#routeEmpty').hidden = true;
      evaluateStationsOnRoute({ fit: true });
    } finally {
      btn.disabled = false;
      btn.textContent = 'Buscar en ruta';
    }
  }

  function evaluateStationsOnRoute({ fit = false } = {}) {
    const rd = state.route.data;
    if (!rd) return;
    const maxDetour = Number($('#routeMaxDetour').value) || 5;
    const sortBy = $('#routeSort').value || 'net';
    const liters = state.liters;
    const cons = state.cons;
    const key = state.fuel.key;

    const padLat = (maxDetour + 1) / 111.0;
    const padLng = (maxDetour + 1) / (111.0 * rd.cosLat);
    const { minLat, maxLat, minLng, maxLng } = rd.bbox;

    const matches = [];
    let sumP = 0;
    for (const s of state.stations) {
      const p = s.prices[key];
      if (!(p > 0)) continue;
      if (state.brand && s.brand !== state.brand) continue;
      if (s.lat < minLat - padLat || s.lat > maxLat + padLat || s.lng < minLng - padLng || s.lng > maxLng + padLng) continue;
      const { distKm, kmAlong } = pointToRoute(s.lat, s.lng, rd.coords, rd.cumKm, rd.cosLat);
      if (distKm <= maxDetour) {
        const detourRoad = distKm * 2 * ROAD_FACTOR;
        const detourCost = (detourRoad * cons / 100) * p;
        const netCost = liters * p + detourCost;
        matches.push({ s, p, distKm, kmAlong, detourRoad, detourCost, netCost });
        sumP += p;
      }
    }
    const avgP = matches.length ? sumP / matches.length : (state.stats?.nat.avg || 0);
    for (const m of matches) m.savings = (liters * avgP) - m.netCost;

    const leg = state.route.leg;
    const filtered = matches.filter(m => {
      if (leg === 'all') return true;
      const frac = m.kmAlong / (rd.totalKm || 1);
      if (leg === '1') return frac <= 1 / 3;
      if (leg === '2') return frac > 1 / 3 && frac <= 2 / 3;
      return frac > 2 / 3;
    });

    if (sortBy === 'price') filtered.sort((a, b) => a.p - b.p || a.distKm - b.distKm);
    else if (sortBy === 'km') filtered.sort((a, b) => a.kmAlong - b.kmAlong);
    else filtered.sort((a, b) => a.netCost - b.netCost);

    state.route.matches = filtered;
    drawRouteOnMap(rd, filtered.slice(0, 5), fit);
    renderRoutePanel(rd, matches.length, avgP, filtered);
  }

  function drawRouteOnMap(rd, topStops, fit) {
    routeLayer.clearLayers();
    L.polyline(rd.fullCoords, { color: '#ffffff', weight: 8, opacity: 0.9, interactive: false }).addTo(routeLayer);
    const line = L.polyline(rd.fullCoords, {
      color: '#2563eb', weight: 4.5, opacity: 0.9,
      dashArray: rd.approx ? '8 8' : null, interactive: false,
    }).addTo(routeLayer);

    L.marker([state.route.from.lat, state.route.from.lng], {
      icon: L.divIcon({ className: '', html: '<div class="rt-end">A</div>', iconSize: [28, 28], iconAnchor: [14, 14] }),
      zIndexOffset: 9000,
    }).addTo(routeLayer).bindTooltip(`Origen: ${state.route.from.label}`);

    L.marker([state.route.to.lat, state.route.to.lng], {
      icon: L.divIcon({ className: '', html: '<div class="rt-end dest">B</div>', iconSize: [28, 28], iconAnchor: [14, 14] }),
      zIndexOffset: 9000,
    }).addTo(routeLayer).bindTooltip(`Destino: ${state.route.to.label}`);

    topStops.forEach((m, i) => {
      const mk = L.marker([m.s.lat, m.s.lng], {
        icon: L.divIcon({
          className: 'st-icon', iconSize: null,
          html: `<div class="rt-stop"><b>${i + 1}</b>${fmtPrice(m.p)} €</div>`,
        }),
        zIndexOffset: 8000 - i * 10,
      }).addTo(routeLayer);
      mk.on('click', () => focusStation(m.s));
    });

    if (fit) map.fitBounds(line.getBounds(), { padding: [45, 45] });
  }

  function renderRoutePanel(rd, totalMatches, avgP, list) {
    const sum = $('#routeSummary');
    const best = list[0];
    const maxSave = best ? Math.max(0, best.savings) : 0;
    sum.innerHTML = `
      <div class="list-title">
        <strong>${esc(state.route.from.label)} → ${esc(state.route.to.label)}</strong>
        ${rd.approx ? '<span class="badge warn">Estimada</span>' : '<span class="badge blue">Por carretera</span>'}
      </div>
      <div class="summary-grid">
        <div class="summary-kv"><span>Distancia</span><strong>${fmtInt(rd.totalKm)} km · ${fmtDur(rd.durationMin)}</strong></div>
        <div class="summary-kv"><span>Media en ruta</span><strong>${avgP ? fmtPrice(avgP) + ' ' + state.fuel.unit : '–'}</strong></div>
        <div class="summary-kv"><span>Ahorro máx. (${state.liters}L)</span><strong class="c-cheap">${maxSave > 0.1 ? fmtEur(maxSave) : '–'}</strong></div>
      </div>`;
    sum.hidden = false;

    const block = $('#routeResultsBlock');
    block.hidden = false;
    $('#routeCountPill').textContent = `${fmtInt(list.length)} de ${fmtInt(totalMatches)}`;

    const ol = $('#routeList');
    if (!list.length) {
      ol.innerHTML = `<li class="empty">No hay gasolineras con ${esc(state.fuel.label)} en este tramo con un desvío de ${$('#routeMaxDetour').value} km. Prueba a ampliar el desvío.</li>`;
      return;
    }
    ol.innerHTML = list.slice(0, 15).map((m, i) => {
      const mk = state.markers.get(m.s.id);
      const cls = CLASS_NAMES[mk ? mk._cls : 1];
      const saveBadge = m.savings >= 0.5
        ? `<span class="badge good">Ahorras ${fmtEur(m.savings)}</span>` : '';
      return `<li><button class="item" type="button" data-id="${esc(m.s.id)}">
        <span class="rank">${i + 1}</span>
        <span class="info">
          <b>${esc(m.s.rotulo)}</b>
          <span>${esc(m.s.loc)} · ${esc(m.s.dir)}</span>
          <div class="badges">
            <span class="badge blue">km ${Math.round(m.kmAlong)}</span>
            <span class="badge">+${fmtKm(m.distKm)} de ruta</span>
            ${saveBadge}
          </div>
        </span>
        <span class="price ${cls}">${fmtPrice(m.p)}<small>${fmtEur(m.netCost)} total</small></span>
      </button></li>`;
    }).join('');
  }

  function clearRoute() {
    state.route.data = null;
    state.route.matches = [];
    routeLayer.clearLayers();
    $('#routeSummary').hidden = true;
    $('#routeResultsBlock').hidden = true;
    $('#btnClearRoute').hidden = true;
    $('#routeEmpty').hidden = false;
    setPickTarget(null);
  }

  // ---------------------------------------------------------------- SECCIÓN 4: GUÍA Y PROVINCIAS
  function renderProvinceGrid(filterText = '') {
    if (!state.places || !state.stats) return;
    const q = norm(filterText);
    const items = state.places.provs
      .map(p => ({ ...p, avg: state.stats.byProv.get(p.key)?.avg }))
      .filter(p => Number.isFinite(p.avg) && (!q || p.nk.includes(q)))
      .sort((a, b) => a.avg - b.avg);

    $('#provGrid').innerHTML = items.map(p => `
      <button type="button" class="prov-item" data-prov-key="${esc(p.key)}" title="Ver gasolineras en ${esc(p.label)}">
        <span>${esc(p.label)}</span>
        <strong>${fmtPrice(p.avg)}</strong>
      </button>`).join('') || '<p class="muted small">Sin resultados.</p>';
  }

  // ---------------------------------------------------------------- Pestañas, sincronización y PWA
  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.tab').forEach(b => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    document.querySelectorAll('.tab-view').forEach(v => {
      v.hidden = v.id !== `view-${tab}`;
    });
    if (tab !== 'route' && state.route.pickTarget) setPickTarget(null);
    $('#panelBody').scrollTop = 0;
    if ($('#app').classList.contains('panel-collapsed')) {
      $('#app').classList.remove('panel-collapsed');
      $('#panelToggle').setAttribute('aria-expanded', 'true');
      setTimeout(() => map.invalidateSize(), 260);
    }
  }

  function syncFuelSelectors() {
    const html = FUELS.map(f => `<option value="${f.id}" ${f.id === state.fuel.id ? 'selected' : ''}>${esc(f.label)} (${esc(f.sub)})</option>`).join('');
    $('#routeFuelSelect').innerHTML = html;
    $('#calcFuelSelect').innerHTML = html;
    const radio = document.querySelector(`input[name="fuel"][value="${state.fuel.id}"]`);
    if (radio) radio.checked = true;
  }

  function selectFuelById(id) {
    const f = FUELS.find(x => x.id === id);
    if (!f || f === state.fuel) return;
    state.fuel = f;
    savePrefs();
    if (state.stations.length) {
      map.closePopup();
      rebuildMarkers();
    } else {
      syncFuelSelectors();
    }
  }

  function syncVehicleInputs(liters, cons, { keepCar = false, sourceEl = null } = {}) {
    let changed = false;
    if (Number.isFinite(liters) && liters >= 1 && liters <= 500) {
      state.liters = liters;
      changed = true;
      for (const sel of ['#routeLiters', '#calcLiters', '#bestLiters']) {
        const el = $(sel);
        if (el && el !== sourceEl && Number(el.value) !== liters) el.value = String(liters);
      }
    }
    if (Number.isFinite(cons) && cons >= 0.5 && cons <= 200) {
      state.cons = cons;
      changed = true;
      if (!keepCar) state.carModel = null;
      for (const sel of ['#routeCons', '#calcCons', '#bestCons']) {
        const el = $(sel);
        if (el && el !== sourceEl && Number(el.value) !== cons) el.value = String(cons);
      }
      updateCarUI();
    }
    if (changed) {
      savePrefs();
      updateCalcVerdict();
      if (state.bestCache) renderBestRealResults({ fit: false });
      if (state.route.data) evaluateStationsOnRoute({ fit: false });
    }
  }

  function applyUrlParams() {
    const params = new URLSearchParams(location.search);
    const fuel = params.get('carburante');
    if (fuel && FUELS.some(f => f.id === fuel)) selectFuelById(fuel);

    const prov = params.get('provincia');
    if (prov && state.places) {
      const target = slugify(prov);
      const match = state.places.provs.find(p => p.slug === target || norm(p.label) === norm(prov));
      if (match) {
        $('#searchInput').value = match.label;
        setFilter({ label: `Provincia: ${match.label}`, test: (s) => s.provKey === match.key, slug: match.slug });
      }
    }
    const mun = params.get('municipio');
    if (mun && state.places && !prov) {
      const target = slugify(mun);
      const match = state.places.muns.find(m => m.slug === target || norm(m.label) === norm(mun));
      if (match) {
        $('#searchInput').value = match.label;
        setFilter({ label: `Municipio: ${match.label} (${match.sub})`, test: (s) => s.munKey === match.key });
      }
    }
    const tab = params.get('tab');
    if (tab && ['explore', 'calc', 'route', 'guide'].includes(tab)) switchTab(tab);
  }

  let deferredInstall = null;
  function initPWA() {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstall = e;
      $('#btnInstall').hidden = false;
      $('#btnInstallGuide').hidden = false;
    });
    const doInstall = async () => {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      const { outcome } = await deferredInstall.userChoice;
      if (outcome === 'accepted') {
        $('#btnInstall').hidden = true;
        $('#btnInstallGuide').hidden = true;
        toast('Aplicación instalada correctamente');
      }
      deferredInstall = null;
    };
    $('#btnInstall').addEventListener('click', doInstall);
    $('#btnInstallGuide').addEventListener('click', doInstall);
  }

  // ---------------------------------------------------------------- UI Bindings
  function buildFuelChips() {
    const box = $('#fuelChips');
    box.innerHTML = FUELS.map(f => `
      <label class="chip">
        <input type="radio" name="fuel" value="${f.id}" ${f.id === state.fuel.id ? 'checked' : ''}>
        <span>${esc(f.label)}<small>${esc(f.sub)}</small></span>
      </label>`).join('');
    box.addEventListener('change', (e) => selectFuelById(e.target.value));
    syncFuelSelectors();
  }

  function bindUI() {
    buildFuelChips();
    initCarBrandOptions();
    syncVehicleInputs(state.liters, state.cons, { keepCar: true });
    updateCarUI();

    const updateFiltersDot = () => {
      const active = !!state.brand || state.colorRef !== 'nat' || state.radiusKm !== 5;
      if ($('#filtersDot')) $('#filtersDot').hidden = !active;
    };
    const ft = $('#btnFiltersToggle');
    if (ft) {
      ft.addEventListener('click', () => {
        const drawer = $('#filtersDrawer');
        const open = drawer.hidden;
        drawer.hidden = !open;
        ft.setAttribute('aria-expanded', String(open));
      });
    }

    document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
    document.querySelectorAll('[data-goto-tab]').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.gotoTab)));

    $('#routeFuelSelect').addEventListener('change', (e) => selectFuelById(e.target.value));
    $('#calcFuelSelect').addEventListener('change', (e) => selectFuelById(e.target.value));

    $('#btnRefresh').addEventListener('click', () => refreshFromNetwork({ manual: true }));
    $('#bannerClose').addEventListener('click', hideBanner);
    $('#loaderRetry').addEventListener('click', () => init());

    $('#brandSelect').addEventListener('change', (e) => {
      state.brand = e.target.value;
      updateFiltersDot();
      map.closePopup();
      applyFilters();
      if (state.route.data) evaluateStationsOnRoute();
      if (state.bestLastOrigin) {
        state.bestCache = null;
        computeBestRealStations({ fit: false });
      }
    });

    const rs = $('#radiusSelect');
    rs.value = String(state.radiusKm);
    rs.addEventListener('change', () => {
      state.radiusKm = Number(rs.value);
      updateFiltersDot();
      savePrefs();
      if (state.user) showUserArea(state.user.lat, state.user.lng);
    });
    $('#btnNear').addEventListener('click', locateUser);

    document.querySelectorAll('input[name="colorRef"]').forEach(r => {
      r.checked = r.value === state.colorRef;
      r.addEventListener('change', () => {
        state.colorRef = r.value;
        updateFiltersDot();
        savePrefs();
        if (state.stations.length) rebuildMarkers();
      });
    });
    updateFiltersDot();

    // Buscador Explorar
    const input = $('#searchInput');
    const onType = debounce(() => renderSuggestions(buildSuggestions(input.value), input.value.trim()), 140);
    input.addEventListener('input', () => {
      $('#searchClear').hidden = !(input.value || state.filter);
      onType();
    });
    input.addEventListener('focus', () => { if (input.value.trim().length >= 2) onType(); });
    input.addEventListener('keydown', (e) => {
      const open = !$('#suggestions').hidden;
      if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) onType(); else setActiveSuggestion(sgActive + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (open) setActiveSuggestion(sgActive - 1); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (open && sgActive >= 0 && sgItems[sgActive]) chooseSuggestion(sgItems[sgActive]);
        else {
          closeSuggestions();
          const v = input.value.trim();
          if (!v) { setFilter(null); return; }
          const items = buildSuggestions(v);
          const exact = items.find(it => it.type !== 'station' && norm(it.label) === norm(v));
          if (exact) chooseSuggestion(exact); else applyTextFilter(v);
        }
      } else if (e.key === 'Escape') closeSuggestions();
    });
    $('#suggestions').addEventListener('mousedown', (e) => {
      const li = e.target.closest('li[data-i]');
      if (!li) return;
      e.preventDefault();
      chooseSuggestion(sgItems[Number(li.dataset.i)]);
    });
    input.addEventListener('blur', () => setTimeout(closeSuggestions, 150));
    $('#searchClear').addEventListener('click', () => { input.value = ''; closeSuggestions(); setFilter(null); input.focus(); });
    $('#activeFilter').addEventListener('click', (e) => {
      if (e.target.closest('button')) { input.value = ''; setFilter(null); }
    });

    // Clic en listas de estaciones
    for (const sel of ['#topList', '#routeList', '#bestList']) {
      $(sel).addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-id]');
        if (!btn) return;
        const m = state.markers.get(btn.dataset.id);
        if (!m) return;
        if (btn.dataset.bestItem && state.bestLastOrigin) {
          drawDetourPath(state.bestLastOrigin, m._st);
        }
        focusStation(m._st);
      });
    }

    // ---- Modal selector de coche ----
    document.querySelectorAll('[data-open-car-modal]').forEach(b => b.addEventListener('click', openCarModal));
    $('#carModalClose').addEventListener('click', closeCarModal);
    $('#carModal').addEventListener('click', (e) => { if (e.target === $('#carModal')) closeCarModal(); });
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#carModal').hidden) closeCarModal(); });
    $('#carSearch').addEventListener('input', renderCarList);
    if ($('#carBrandFilter')) {
      $('#carBrandFilter').addEventListener('change', (e) => {
        carBrandFilter = e.target.value;
        renderCarList();
      });
    }
    $('#carTypeFilters').addEventListener('click', (e) => {
      const pill = e.target.closest('.car-pill');
      if (!pill) return;
      carTypeFilter = pill.dataset.carType;
      $('#carTypeFilters').querySelectorAll('.car-pill').forEach(p => p.classList.toggle('active', p === pill));
      renderCarList();
    });
    $('#carList').addEventListener('click', (e) => {
      const opt = e.target.closest('button[data-car-id]');
      if (!opt) return;
      const car = CAR_MODELS.find(c => c.id === opt.dataset.carId);
      if (car) selectCarModel(car);
    });
    $('#carClearModel').addEventListener('click', () => {
      state.carModel = null;
      savePrefs();
      updateCarUI();
      closeCarModal();
    });

    // ---- Bindings ¿Compensa? ----
    document.querySelectorAll('input[name="calcMode"]').forEach(r => r.addEventListener('change', () => toggleCalcMode(r.value)));
    for (const sel of ['#calcPriceA', '#calcPriceB']) {
      $(sel).addEventListener('input', () => { state.calcStations = null; updateCalcVerdict(); });
      $(sel).addEventListener('change', () => { state.calcStations = null; updateCalcVerdict(); });
    }
    for (const sel of ['#calcRoundTrip', '#calcWear']) {
      $(sel).addEventListener('change', updateCalcVerdict);
    }
    $('#calcKm').addEventListener('input', () => {
      state.calcRoad = null;
      $('#calcRoadBadge').className = 'muted tiny';
      $('#calcRoadBadge').textContent = 'Distancia manual';
      updateCalcVerdict();
    });
    for (const ev of ['input', 'change']) {
      $('#calcLiters').addEventListener(ev, (e) => syncVehicleInputs(parseNum(e.target.value), NaN, { sourceEl: e.target }));
      $('#calcCons').addEventListener(ev, (e) => syncVehicleInputs(NaN, parseNum(e.target.value), { sourceEl: e.target }));
    }
    $('#btnCalcFillNational').addEventListener('click', () => {
      if (!state.stats?.nat.n) return;
      state.calcRoad = null;
      state.calcStations = 'national';
      refreshCalcPricesForFuel();
      $('#calcRoadBadge').className = 'muted tiny';
      $('#calcRoadBadge').textContent = 'Distancia manual';
    });
    $('#btnCalcSwap').addEventListener('click', () => {
      const a = $('#calcPriceA').value, na = $('#calcNameA').textContent;
      $('#calcPriceA').value = $('#calcPriceB').value; $('#calcNameA').textContent = $('#calcNameB').textContent;
      $('#calcPriceB').value = a; $('#calcNameB').textContent = na;
      if (state.calcStations && typeof state.calcStations === 'object') {
        state.calcStations = { a: state.calcStations.b, b: state.calcStations.a };
      } else {
        state.calcStations = null;
      }
      updateCalcVerdict();
    });
    $('#btnClearDetourLine').addEventListener('click', clearDetourLine);
    updateCalcVerdict();

    // ---- Bindings Mejor opción real ----
    attachPlacePicker('#bestOrigin', '#bestOriginSg', (pt) => { state.bestOrigin = pt; });
    $('#btnBestGeo').addEventListener('click', () => {
      requestGeo((lat, lng) => {
        state.bestOrigin = { lat, lng, label: 'Mi ubicación' };
        $('#bestOrigin').value = 'Mi ubicación';
        computeBestRealStations({ fit: true });
      });
    });
    $('#btnBestCenter').addEventListener('click', () => {
      const c = map.getCenter();
      state.bestOrigin = { lat: c.lat, lng: c.lng, label: 'Centro del mapa' };
      $('#bestOrigin').value = 'Centro del mapa';
      computeBestRealStations({ fit: true });
    });
    $('#btnCalcBest').addEventListener('click', () => computeBestRealStations({ fit: true }));
    $('#bestRadius').addEventListener('change', () => state.bestLastOrigin && computeBestRealStations({ fit: true }));
    $('#bestWear').addEventListener('change', () => state.bestCache && renderBestRealResults({ fit: false }));
    for (const ev of ['input', 'change']) {
      $('#bestLiters').addEventListener(ev, (e) => syncVehicleInputs(parseNum(e.target.value), NaN, { sourceEl: e.target }));
      $('#bestCons').addEventListener(ev, (e) => syncVehicleInputs(NaN, parseNum(e.target.value), { sourceEl: e.target }));
    }

    // ---- Bindings En ruta ----
    attachPlacePicker('#routeFrom', '#routeFromSg', (pt) => { state.route.from = pt; });
    attachPlacePicker('#routeTo', '#routeToSg', (pt) => { state.route.to = pt; });
    $('#btnRouteGeo').addEventListener('click', () => {
      requestGeo((lat, lng) => {
        state.route.from = { lat, lng, label: 'Mi ubicación' };
        $('#routeFrom').value = 'Mi ubicación';
        toast('Origen fijado en tu ubicación');
      });
    });
    $('#btnRoutePickFrom').addEventListener('click', () => setPickTarget('from'));
    $('#btnRoutePickTo').addEventListener('click', () => setPickTarget('to'));
    $('#btnRouteSwap').addEventListener('click', () => {
      const tmpPt = state.route.from; state.route.from = state.route.to; state.route.to = tmpPt;
      const tmpVal = $('#routeFrom').value; $('#routeFrom').value = $('#routeTo').value; $('#routeTo').value = tmpVal;
      if (state.route.from && state.route.to && state.route.data) calculateRoute();
    });
    $('#btnCalcRoute').addEventListener('click', calculateRoute);
    $('#btnClearRoute').addEventListener('click', clearRoute);
    $('#routeMaxDetour').addEventListener('change', () => state.route.data && evaluateStationsOnRoute());
    $('#routeSort').addEventListener('change', () => state.route.data && evaluateStationsOnRoute());
    for (const ev of ['input', 'change']) {
      $('#routeLiters').addEventListener(ev, (e) => syncVehicleInputs(parseNum(e.target.value), NaN, { sourceEl: e.target }));
      $('#routeCons').addEventListener(ev, (e) => syncVehicleInputs(NaN, parseNum(e.target.value), { sourceEl: e.target }));
    }
    document.querySelectorAll('input[name="routeLeg"]').forEach(r => r.addEventListener('change', () => {
      state.route.leg = r.value;
      if (state.route.data) evaluateStationsOnRoute();
    }));

    // ---- Bindings Guía / Provincias ----
    $('#provFilter').addEventListener('input', (e) => renderProvinceGrid(e.target.value));
    $('#provGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-prov-key]');
      if (!btn || !state.places) return;
      const p = state.places.provs.find(x => x.key === btn.dataset.provKey);
      if (!p) return;
      $('#searchInput').value = p.label;
      switchTab('explore');
      setFilter({ label: `Provincia: ${p.label}`, test: (s) => s.provKey === p.key, slug: p.slug });
      if (history.replaceState && location.protocol.startsWith('http')) {
        history.replaceState(null, '', `?provincia=${encodeURIComponent(p.slug)}`);
      }
    });

    // Panel plegable móvil
    const app = $('#app');
    const toggle = () => {
      const collapsed = app.classList.toggle('panel-collapsed');
      $('#panelToggle').setAttribute('aria-expanded', String(!collapsed));
      setTimeout(() => map.invalidateSize(), 260);
    };
    $('#panelToggle').addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
    $('.panel-head').addEventListener('click', (e) => {
      if (e.target.closest('#btnInstall')) return;
      if (window.matchMedia('(max-width: 820px)').matches) toggle();
    });
    window.addEventListener('resize', debounce(() => map.invalidateSize(), 200));

    window.addEventListener('online', () => {
      if (state.source === 'offline') refreshFromNetwork({ manual: false });
    });
  }

  // ---------------------------------------------------------------- Estado / Loader
  function showLoader(text, sub) {
    const l = $('#loader');
    l.hidden = false;
    l.classList.remove('error');
    $('#loaderText').textContent = text;
    if (sub !== undefined) $('#loaderSub').textContent = sub;
    $('#loaderRetry').hidden = true;
    $('#loaderBar').style.width = '0%';
  }
  const hideLoader = () => { $('#loader').hidden = true; };

  function setLoaderProgress(received, total) {
    const t = total || APPROX_SIZE;
    const pct = Math.min(99, Math.round((received / t) * 100));
    $('#loaderBar').style.width = `${pct}%`;
    $('#loaderSub').textContent = `Descargando precios… ${(received / 1e6).toFixed(1).replace('.', ',')} MB${total ? ` de ${(total / 1e6).toFixed(1).replace('.', ',')} MB` : ''}`;
  }

  function setRefreshBusy(busy) {
    const b = $('#btnRefresh');
    b.disabled = busy;
    b.classList.toggle('loading', busy);
    b.querySelector('span').textContent = busy ? 'Actualizando…' : 'Actualizar';
  }

  function renderStatus() {
    const r = state.record;
    if (!r) return;
    const d = parseApiDate(r.fecha);
    $('#dataDate').textContent = d ? `${fmtDate(d)} · ${fmtTime(d)} h` : (r.fecha || 'Fecha desconocida');
    const dl = new Date(r.downloadedAt);
    const when = todayKey(dl) === todayKey() ? `hoy a las ${fmtTime(dl)}` : `el ${fmtDate(dl)} a las ${fmtTime(dl)}`;
    const n = fmtInt(state.stations.length);
    const sub = $('#dataSub');
    sub.classList.toggle('warn', state.source === 'offline' || state.source === 'stale');
    sub.textContent = {
      network: `Descargados ${when} · ${n} estaciones`,
      cache: `Caché local (${when}) · ${n} estaciones`,
      stale: `Datos guardados ${when} · buscando nuevos…`,
      offline: `Sin conexión: últimos datos guardados (${when})`,
    }[state.source] || '';
    document.title = `Gasolineras España · Precios ${d ? fmtDate(d) : ''}`;
  }

  let urlParamsApplied = false;
  function useDataset(record, data, source) {
    const json = data || JSON.parse(record.json);
    state.record = record;
    state.source = source;
    state.stations = normalizeStations(json.ListaEESSPrecio);
    buildBrands();
    buildPlaceIndex();
    rebuildMarkers();
    renderStatus();
    hideLoader();
    if (!urlParamsApplied) {
      urlParamsApplied = true;
      applyUrlParams();
      if (state.stats?.nat.n) {
        $('#calcPriceA').value = state.stats.nat.avg.toFixed(3);
        $('#calcNameA').textContent = `Media nacional (${state.fuel.label})`;
        $('#calcPriceB').value = state.stats.nat.p33.toFixed(3);
        $('#calcNameB').textContent = 'Estación barata (tercio bajo)';
        updateCalcVerdict();
      }
    }
  }

  async function saveRecord(record) {
    try { await idbPut(CACHE_KEY, record); return true; }
    catch (err) { console.warn('[gasolineras] No se pudo guardar en IndexedDB:', err); return false; }
  }

  async function refreshFromNetwork({ manual }) {
    if (state.loading) return;
    state.loading = true;
    setRefreshBusy(true);
    const hasData = state.stations.length > 0;
    if (!hasData) showLoader('Descargando precios del Ministerio…');
    try {
      const { record, data } = await downloadDataset(hasData ? null : setLoaderProgress);
      if (!hasData) { $('#loaderText').textContent = 'Procesando estaciones…'; $('#loaderBar').style.width = '100%'; }
      await new Promise(r => setTimeout(r, 30));
      useDataset(record, data, 'network');
      hideBanner();
      const saved = await saveRecord(record);
      if (manual) toast(saved ? 'Precios actualizados y guardados en este dispositivo' : 'Precios actualizados');
    } catch (err) {
      console.error('[gasolineras] Error descargando precios:', err);
      if (hasData) {
        if (state.source !== 'network' && state.source !== 'cache') state.source = 'offline';
        renderStatus();
        const d = parseApiDate(state.record.fecha);
        showBanner(`${navigator.onLine ? 'No se pudo contactar con el Ministerio' : 'Sin conexión'}. Mostrando últimos precios guardados${d ? ` (${fmtDate(d)} ${fmtTime(d)})` : ''}.`);
        if (manual) toast('No se pudieron actualizar los precios. Inténtalo más tarde.');
      } else {
        const l = $('#loader');
        l.classList.add('error');
        $('#loaderText').textContent = 'No se pudieron descargar los precios';
        $('#loaderSub').textContent = `${err.message || err}. Comprueba tu conexión e inténtalo de nuevo.`;
        $('#loaderRetry').hidden = false;
        $('#dataDate').textContent = 'Sin datos';
        $('#dataSub').textContent = 'No hay precios guardados en este dispositivo';
      }
    } finally {
      state.loading = false;
      setRefreshBusy(false);
    }
  }

  // ---------------------------------------------------------------- Arranque
  let mapReady = false;
  async function init() {
    if (!window.L || !L.markerClusterGroup) {
      showLoader('No se pudieron cargar las librerías del mapa', 'Comprueba tu conexión y recarga la página.');
      $('#loader').classList.add('error');
      return;
    }
    if (!mapReady) { initMap(); bindUI(); initPWA(); mapReady = true; }

    showLoader('Comprobando precios guardados…', 'Buscando datos en este dispositivo (IndexedDB)');
    let cached = null;
    try { cached = await idbGet(CACHE_KEY); }
    catch (err) { console.warn('[gasolineras] IndexedDB no disponible:', err); }

    if (cached && cached.json) {
      const fresh = cached.dayKey === todayKey();
      try { useDataset(cached, null, fresh ? 'cache' : 'stale'); }
      catch (err) { console.warn('[gasolineras] Caché corrupta, se descarta:', err); cached = null; state.stations = []; }
      if (cached && fresh) return;
    }
    await refreshFromNetwork({ manual: false });
  }

  window.gasApp = {
    state,
    CAR_MODELS,
    get map() { return map; },
    get cluster() { return cluster; },
    parseNum,
    idbGet: () => idbGet(CACHE_KEY),
    refresh: () => refreshFromNetwork({ manual: true }),
    switchTab,
    calculateRoute,
    openCarModal,
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
