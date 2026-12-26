"""Une las bases abiertas en src/data/materiales.json. Uso: python3 crear.py <carpeta con las bases>"""
import glob, json, re, sys, os, collections
B = sys.argv[1]; OUT = os.path.join(os.path.dirname(__file__), '../../src/data/materiales.json')
SRC = {
 'omd': ['Open Materials Database', 'https://github.com/iggypcnfsky/openmaterialsdb', 'CC0', 'alta'],
 'usda': ['USDA Wood Handbook, FPL-GTR-190 (tablas 5-3a y 5-5a)', 'https://ww2.arb.ca.gov/sites/default/files/barcu/regact/2014/capandtradeprf14/usfswoodhandbook2010.pdf', 'dominio público (EE. UU.)', 'alta'],
 'coors': ['CoorsTek, propiedades de cerámicas', 'https://coorstek.com/media/4244/ceramic-material-properties.pdf', 'ficha del fabricante', 'alta'],
 'zcu': ['Univ. de Bohemia Occidental: ensayo de 10 filamentos impresos', 'https://www.ping.zcu.cz/cs/Download/E-poster/Comparative-analysis-of-selected-properties-of-FFF-3D-printed-polymers-Daniel-Prusa.pdf', 'dato citado', 'alta'],
 'fc': ['FreeCAD, biblioteca de materiales', 'https://github.com/FreeCAD/FreeCAD/tree/main/src/Mod/Material/Resources/Materials', 'LGPL / CC-BY', 'media'],
 'mit': ['MIT 3.11, valores típicos (D. Roylance)', 'https://web.mit.edu/course/3/3.11/www/modules/props.html', 'uso educativo', 'media'],
 'etb': ['Engineering ToolBox', 'https://www.engineeringtoolbox.com/engineering-materials-properties-d_1225.html', 'dato citado', 'media'],
 'etbw': ['Engineering ToolBox, tableros', 'https://engineeringtoolbox.com/timber-mechanical-properties-d_1789.html', 'dato citado', 'media'],
 'walker': ['Walker Rubber, propiedades de cauchos', 'https://www.walker-rubber.co.uk/knowledge-hub/rubber-material-properties-367', 'dato citado', 'media'],
 'spool': ['SpoolmanDB', 'https://github.com/Donkie/SpoolmanDB', 'MIT', 'media'],
 'ml': ['MaterialLab (su hoja no dice de dónde salió cada dato)', 'https://github.com/PritamGayen/MaterialLab', 'MIT', 'baja'],
}
CONF = {k: v[3] for k, v in SRC.items()}
R = []
def rng(a, b=None):
    a = [x for x in (a, b) if x is not None]
    if not a: return None
    a = [float('%.4g' % x) for x in a]
    return a[0] if len(a) == 1 or a[0] == a[1] else [min(a), max(a)]
def add(n, c, s, u='', **v):
    v = {k: x for k, x in v.items() if x not in (None, '', [])}
    if v: R.append({'n': re.sub(r'\s+', ' ', n).strip(), 'c': c, 's': s, **v, **({'u': u.strip()} if u else {})})
# ---- FreeCAD
U = {'kg/m^3': ('d', 1e-3), 'g/cm^3': ('d', 1), 'GPa': ('p', 1e3), 'MPa': ('p', 1), 'kPa': ('p', 1e-3), 'Pa': ('p', 1e-6), 'W/m/K': ('k', 1), 'kg/mm^3': ('d', 1e6)}
def fq(t, key):
    m = re.search(r'^\s+%s:\s*"([\d.,eE+-]+)\s*([^"]*)"' % key, t, re.M)
    if not m: return None
    q = U.get(m[2].strip()); return float(m[1].replace(',', '')) * q[1] if q else None
CAT = {'Metal': 'metal', 'Thermoplast': 'plástico', 'Glass': 'vidrio', 'Carbon': 'cerámica', 'Aggregate': 'construcción', 'Wood': 'madera'}
base = B + '/fc/src/Mod/Material/Resources/Materials/Standard/'
for f in sorted(glob.glob(base + '**/*.FCMat', recursive=True)):
    t = open(f).read(); p = f[len(base):].split('/')
    if len(p) < 2: continue
    n = re.search(r'^  Name: "(.*)"', t, re.M)[1]
    E = fq(t, 'YoungsModulus'); d = fq(t, 'Density')
    if d and not .01 < d < 23: continue
    std = re.search(r'StandardCode: "(.*)"', t); num = re.search(r'MaterialNumber: "(.*)"', t)
    sub = p[1] if len(p) > 2 else ''
    pre = {'Steel': 'Acero ', 'Iron': 'Fundición '}.get(sub, '')
    if re.search(r'GJ[LSMV]|\bGG', n): pre = 'Fundición '; n = re.sub('(?i)steel ', '', n)
    add(pre + n if not re.search('steel|iron|acero', n, re.I) else n, CAT[p[0]], 'fc', d=rng(d), E=rng(E / 1e3) if E else None, Sy=rng(fq(t, 'YieldStrength')), Su=rng(fq(t, 'UltimateTensileStrength')), k=rng(fq(t, 'ThermalConductivity')), a=num[1] if num else '')
# ---- openmaterialsdb: solo valores con fuente propia
srcs = {x['id']: x for x in (lambda d: d if isinstance(d, list) else list(d.get('sources', d).values()) if isinstance(d.get('sources', d), dict) else d['sources'])(json.load(open(B + '/openmaterialsdb/data/sources.json')))}
OC = {'Metal': 'metal', 'Composite': 'compuesto', 'Coating': 'recubrimiento', 'Core': 'espuma o núcleo', 'Fibre': 'fibra', 'Resin': 'resina', 'Wood': 'madera', 'Plastic': 'plástico', 'Insulation': 'aislante', 'Decking': 'cubierta', 'Rigging': 'cable y cuerda', 'Cathodic protection': 'metal', 'Sealant': 'sellador', 'Natural': 'natural', 'Rubber': 'caucho', 'Glass': 'vidrio', 'Adhesive': 'adhesivo', 'Other': 'otro'}
MAP = {'density': ('d', 1e-3), 'young_modulus': ('E', 1), 'yield_strength': ('Sy', 1), 'tensile_strength': ('Su', 1), 'elongation_at_break': ('el', 1), 'thermal_conductivity': ('k', 1), 'max_service_temp': ('T', 1), 'hardness_brinell': ('hb', 1), 'compressive_strength': ('Sc', 1), 'flexural_strength': ('Sf', 1)}
units = collections.Counter()
for f in sorted(glob.glob(B + '/openmaterialsdb/data/materials/*.json')):
    d = json.load(open(f)); v = {}; ref = ''
    for k, (o, m) in MAP.items():
        x = (d.get('engineering') or {}).get(k)
        if not isinstance(x, dict) or not x.get('source'): continue
        units[(k, x.get('unit'))] += 1
        vals = [x['value']] if isinstance(x.get('value'), (int, float)) else [x.get('min'), x.get('max')]
        if x.get('unit') == 'MPa' and o == 'E': m = 1e-3
        vals = [y * m for y in vals if isinstance(y, (int, float))]
        if vals: v[o] = rng(*vals[:2]); ref = ref or srcs.get(x['source'], {}).get('url', '')
    if v: add(d['name'], OC[d['category']], 'omd', w=ref, **v)
print(units)
# ---- Maderas
W = '''Aliso rojo (red alder)|.41|68|9.5|40.1
Fresno negro (black ash)|.49|87|11|41.2
Fresno blanco (white ash)|.60|103|12|51.1
Álamo temblón (aspen)|.38|58|8.1|29.3
Tilo americano (basswood)|.37|60|10.1|32.6
Haya americana (beech)|.64|103|11.9|50.3
Abedul amarillo (yellow birch)|.62|114|13.9|56.3
Cerezo negro (black cherry)|.50|85|10.3|49
Álamo (cottonwood)|.40|59|9.4|33.9
Olmo americano (elm)|.50|81|9.2|38.1
Arce duro (sugar maple)|.63|109|12.6|54
Roble rojo (red oak, cherrybark)|.68|125|15.7|60.3
Nogal negro (black walnut)|.55|101|11.6|52.3
Tulipero (yellow-poplar)|.42|70|10.9|38.2
Ciprés calvo (baldcypress)|.46|73|9.9|43.9
Cedro rojo occidental (western redcedar)|.32|51.7|7.7|31.4
Abeto Douglas (Douglas-fir)|.48|85|13.4|49.9
Abeto balsámico (balsam fir)|.35|63|10|36.4
Tsuga occidental (hemlock)|.45|78|11.3|49
Alerce (larch)|.52|90|12.9|52.5
Pino loblolly|.51|88|12.3|49.2
Pino de hoja larga (longleaf)|.59|100|13.7|58.4
Pino ponderosa|.40|65|8.9|36.7
Pino rojo|.46|76|11.2|41.9
Secuoya (redwood)|.40|69|9.2|42.4
Pícea de Sitka (Sitka spruce)|.40|70|10.8|38.7
Balso (balsa)|.16|21.6|3.4|14.9
Caoba africana|.42|73.8|9.7|44.5
Caoba (true mahogany)|.45|79.3|10.3|46.7
Teca (teak)|.55|100.7|10.7|58
Ipé (guayacán, lapacho)|.92|175.1|21.6|89.7'''
for l in W.split('\n'):
    n, d, mor, e, c = l.split('|'); add(n, 'madera', 'usda', u='A lo largo de la fibra, 12 % de humedad. Densidad básica (gravedad específica).', d=float(d), Sf=float(mor), E=float(e), Sc=float(c))
for n, d, s, e in [('Tablero duro (hardboard)', [.9, 1], [31, 56], [3.1, 5.5]), ('MDF', [.7, .9], 36, 3.6), ('Aglomerado (particleboard)', [.6, .8], [15, 24], [2.8, 4.1]), ('OSB', [.5, .8], [22, 35], [4.4, 6.3]), ('Triplex / contrachapado (plywood)', [.4, .6], [34, 43], [7, 8.6])]:
    add(n, 'madera', 'etbw', d=d, Sf=s, E=e)
# ---- Cerámicas
for l in '''Porcelana técnica|2.40|130|104|590|5
Esteatita|2.78|140|110||2.5
Cordierita|2.05|55|40||1.6
Mullita|2.80|170|150|550|3.5
Alúmina 96 % (Al2O3)|3.72|358|303|2068|24.7
Alúmina 99,5 % (Al2O3)|3.90|379|370|2600|30
Alúmina endurecida con zirconia (ZTA)|4.01|450|360|2900|27
Zirconia con itria (Y-TZP)|6.02|1240|210|2500|2.2
Carburo de silicio por reacción (SiC)|3.10|462|393|2700|125
Carburo de silicio sinterizado (SiC)|3.15|480|410|3500|150
Carburo de boro (B4C)|2.5|410|460||90
Carburo de tungsteno (WC, metal duro)|14.9|2330|614|4343|84
Nitruro de aluminio (AlN)|3.26|340|330||80'''.split('\n'):
    n, d, f, e, c, k = l.split('|'); add(n, 'cerámica', 'coors', u='Frágil: resiste compresión, no impacto ni tracción.', d=float(d), Sf=float(f), E=float(e), Sc=float(c) if c else None, k=float(k))
# ---- Filamentos impresos
for l in '''PLA|59|96.72|60.08|4.4|1.24
PETG|72|67.6|48.96|202|
PCTG|76|67.88|44.11|166|
ASA|95|56.4|38.22|5.98|
PVC|75|71.28|46.72|10.9|
PP|50|12.84|12.42|431|
PC (policarbonato)|106|111.06|79.88|7.34|
PA12 (nylon)|46|43.14|40.18|112|
PA + fibra de vidrio|95|63.98|47.65|14.1|
PA + fibra de carbono|147|112.26|82.84|7.07|'''.split('\n'):
    n, t, f, s, e, _ = l.split('|'); add('Filamento ' + n, 'impresión 3D', 'zcu', u='Pieza impresa solo con perímetros, probada a lo largo de las capas; entre capas resiste menos. Temperatura = deflexión térmica (HDT).', T=float(t), Sf=float(f), Su=float(s), el=float(e))
for x in json.load(open(B + '/sp/materials.json')):
    add('Filamento ' + x['material'], 'impresión 3D', 'spool', d=x['density'], u=f"Boquilla {x['extruder_temp']} °C" + (f", cama {x['bed_temp']} °C" if x.get('bed_temp') else '') if x.get('extruder_temp') else '')
# ---- Cauchos
for n, a, b, u in [('Caucho natural (NR)', -50, 80, 'Muy elástico, resiste desgaste y desgarro. Malo con aceite, combustible y ozono. Soportes de motor, antivibratorios, llantas.'), ('SBR', -25, 100, 'Barato, resiste abrasión. Malo con aceite y ozono. Llantas, suelas, acoples.'), ('EPDM', -45, 125, 'Excelente a la intemperie, ozono, agua y vapor. Muy malo con aceite y combustible. Mangueras de radiador, sellos de agua, techos.'), ('Butilo (IIR)', -50, 100, 'Casi no deja pasar gases. Malo con aceites minerales. Neumáticos interiores, diafragmas.'), ('Neopreno (CR)', -35, 100, 'Buena intemperie, se autoextingue, aceite moderado. Mangueras, trajes de buceo, fundas de cable.'), ('Nitrilo (NBR)', -25, 100, 'Excelente con aceite y combustible. Malo con ozono e intemperie. O-rings, empaques, mangueras de gasolina.'), ('Silicona (VMQ)', -80, 300, 'Rango térmico enorme, apta para alimentos. Poca resistencia mecánica y mala con derivados del petróleo.'), ('Vitón (FKM)', -10, 205, 'Excelente con calor, aceite, combustible y ácidos. Malo en frío y con cetonas. Límite continuo 205 °C, picos de 300 °C.'), ('TPE', -40, 120, 'Se moldea y recicla como plástico; se derrite con calor. Empuñaduras, sellos, suelas.'), ('Corcho con nitrilo', -20, 120, 'Muy compresible, resiste aceite. Tapas de válvulas, juntas antivibración.')]:
    add(n, 'caucho', 'walker', u=u, T=b, Tm=a)
# ---- MIT 3.11
for l in '''Concreto|construcción|2.5|48|25|3||.75|frágil: tracción casi nula
Granito|construcción|2.6|66||60|.1|1.5|
Vidrio sodocálcico|vidrio|2.5|65||35||.71|frágil
Corcho|natural|.18|.032|1.4|1.5|80|.074|
Hueso compacto|natural|2|14|100|100|9|5|
Fibra de vidrio laminada (GFRP)|compuesto|1.8|26|125|530|2|40|
Epoxi curado|resina|1.2|3.5|45|45|4|.5|
Poliuretano elastómero|caucho|1.2|.025|30|30|500|.3|
Polibutadieno|caucho|.91|.0016|2.1|2.1|500|.087|
Polietileno HDPE|plástico|.95|.7|25|33|90|3.5|
Polipropileno (PP)|plástico|.89|.9|35|45|90|3|
Policarbonato (PC)|plástico|1.2|2.7|70|77|60|2.6|
PVC rígido|plástico|1.4|1.5|53|60|50|.54|
Nylon (poliamida)|plástico|1.1|3|40|55|5|3|
Titanio Ti-6Al-4V|metal|4.5|100|910|950|15|85|
Acero 4340 alta resistencia|metal|7.8|210|1240|1550|2.5|100|
Acero 1020|metal|7.8|210|200|380|25|140|
Aluminio 7075-T6|metal|2.7|70|500|570|12|28|
Latón 70/30 recocido|metal|8.4|130|75|325|70|80|
Aleaciones de níquel|metal|8.5|180|900|1200|30|93|
Aleaciones de plomo|metal|11.1|16|33|42|60|40|
Aleación de berilio|metal|2.9|245|360|500|6|5|El polvo de berilio es tóxico.
Cermet Co/WC|cerámica|11.5|470|650|1200|2.5|13|'''.split('\n'):
    n, c, *v, u = l.split('|'); v = [float(x) if x else None for x in v]; add(n, c, 'mit', u=u, d=v[0], E=v[1], Sy=v[2], Su=v[3], el=v[4], Kc=v[5])
# ---- Engineering ToolBox (compuestos y otros que faltan)
for n, c, d, e, s, a, b in [('Epoxi con 35 % fibra de vidrio', 'compuesto', 1.9, 25, 300, 80, 200), ('Poliéster con 35 % fibra de vidrio', 'compuesto', 2.0, 15.7, 130, 80, 125), ('Nylon con 35 % fibra de vidrio', 'compuesto', 1.6, 14.5, 200, 75, 110), ('Fibra de carbono con epoxi (61 %)', 'compuesto', 1.6, 142, 1730, 80, 215), ('Kevlar con epoxi (53 %)', 'compuesto', 1.35, 63.6, 1100, 80, 215), ('Fundición gris grado 20', 'metal', 7.15, 100, 140, 230, 300), ('Acero AISI 1045', 'metal', [7.7, 8.03], 205, 585, 500, 650), ('Aluminio 6061-T6', 'metal', 2.7, 69, 270, 150, 250), ('Óxido de magnesio (MgO)', 'cerámica', 3.6, 205, 60, 900, 1000), ('Nylon 6/6', 'plástico', 1.15, [2, 3.6], 82, 75, 100)]:
    add(n, c, 'etb', d=d, E=e, Su=s, T=[a, b])
# ---- MaterialLab: por confirmar
def first(s):
    s = re.sub(r'(?<=\d),(?=\d{3})', '', str(s or '')); return [float(x) for x in re.findall(r'\d+(?:\.\d+)?', s)]
def span(s):
    s = re.sub(r'\([^)]*\)', '', str(s or '')); x = first(s); return rng(min(x), max(x)) if x else None
def el(s): m = re.search(r'E\s*=\s*([\d.]+)', str(s or '')); return float(m[1]) if m else None
for fn in ('STEEL', 'COPPER'):
    for x in json.load(open(f'{B}/ml_ML_{fn}_WORKBOOK_ROWS.json')):
        f = x['fields']; app = f.get('applications') or f.get('commonApplications') or ''
        add(x['gradeDesignation'], 'metal', 'ml', u=str(app)[:140], d=rng(*first(f.get('density'))[:1]) if first(f.get('density')) else None, E=el(f.get('elasticity')), Sy=span(f.get('yield')), Su=span(f.get('uts')), k=span(f.get('thermalConductivity')), cs=str(f.get('corrosion') or '')[:60])
for x in json.load(open(B + '/ml_ML_MASTER_CATALOGUE_DATA.json')):
    add('Aluminio ' + x['grade'], 'metal', 'ml', u=x['commonApplications'][:140], d=x['density_g_cm3'], E=span(x['elasticityModulus_gpa']), Sy=span(x['yieldStrength_mpa']), Su=span(x['tensileStrength_mpa']), k=span(x['thermalConductivity_wmk']), cs=x['corrosionResistance'][:60])
for x in json.load(open(B + '/ml_ML_TMGNZ_WORKBOOK.json')):
    add({'Magnesium': 'Magnesio ', 'Titanium': 'Titanio ', 'Nickel': 'Níquel ', 'Zinc': 'Zinc '}.get(x['cat'], '') + x['name'], 'metal', 'ml', u=str(x.get('commonApplications') or '')[:140], d=x['rho'] / 1000 if x.get('rho') else None, E=x.get('E'), Sy=x.get('ys'), Su=x.get('uts'), k=x.get('k'))
R = [r for r in R if not (isinstance(r.get('d'), (int, float)) and not .005 < r['d'] < 23)]
json.dump({'version': '2026-12-25', 'fuentes': {k: v[:4] for k, v in SRC.items()}, 'materiales': R}, open(OUT, 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(R), os.path.getsize(OUT) // 1024, 'KB'); print(collections.Counter(r['c'] for r in R)); print(collections.Counter(r['s'] for r in R))
# ---- Cruce de la fuente dudosa con las demás
key = lambda n: set(re.findall(r'\b(?:[a-z]?\d{3,5}[a-z]?)\b', n.lower()))
mid = lambda v: v if isinstance(v, (int, float)) else sum(v) / 2
good = [r for r in R if CONF[r['s']] != 'baja' and r['c'] == 'metal']; bad = [r for r in R if r['s'] == 'ml']; dif = collections.defaultdict(list)
for b in bad:
    for g in good:
        if key(b['n']) & key(g['n'] + ' ' + g.get('a', '')):
            for p in ('d', 'E'):
                if p in b and p in g: dif[p].append((abs(mid(b[p]) / mid(g[p]) - 1), b['n'][:30], g['n'][:30], b[p], g[p]))
for p, l in dif.items(): l.sort(reverse=True); print(p, len(l), 'pares; dentro de 5 %:', round(sum(x[0] < .05 for x in l) / len(l) * 100), '%; peores', l[:4])
