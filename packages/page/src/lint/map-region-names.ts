/**
 * Built-in map feature name sets for static authoring lint (`MAP_NAME_MAP_UNKNOWN_TARGET`).
 * Kept in strict lockstep with `contracts/metriccanvas/page/map-regions.json` via unit test.
 */

export const CHINA_MAP_REGIONS: readonly string[] =
  '上海市|云南省|内蒙古自治区|北京市|吉林省|四川省|天津市|宁夏回族自治区|安徽省|山东省|山西省|广东省|广西壮族自治区|新疆维吾尔自治区|江苏省|江西省|河北省|河南省|浙江省|海南省|湖北省|湖南省|甘肃省|福建省|西藏自治区|贵州省|辽宁省|重庆市|陕西省|青海省|黑龙江省'.split(
    '|',
  );

export const WORLD_MAP_REGIONS: readonly string[] = (
  'Afghanistan|Albania|Algeria|Angola|Antarctica|Argentina|Armenia|Australia|Austria|Azerbaijan|Bahamas|Bangladesh|Belarus|Belgium|Belize|Benin|Bhutan|Bolivia|Bosnia and Herz.|Botswana|Brazil|Brunei|Bulgaria|Burkina Faso|Burundi|Cambodia|Cameroon|Canada|Central African Rep.|Chad|Chile|China|Colombia|Congo|Costa Rica|Croatia|Cuba|Cyprus|Czechia|Côte d\'Ivoire|Dem. Rep. Congo|Denmark|Djibouti|Dominican Rep.|Ecuador|Egypt|El Salvador|Eq. Guinea|Eritrea|Estonia|Ethiopia|Falkland Is.|Fiji|Finland|Fr. S. Antarctic Lands|France|Gabon|Gambia|Georgia|Germany|Ghana|Greece|Greenland|Guatemala|Guinea|Guinea-Bissau|Guyana|Haiti|Honduras|Hungary|Iceland|India|Indonesia|Iran|Iraq|Ireland|Israel|Italy|Jamaica|Japan|Jordan|Kazakhstan|Kenya|Kosovo|Kuwait|Kyrgyzstan|Laos|Latvia|Lebanon|Lesotho|Liberia|Libya|Lithuania|Luxembourg|Madagascar|Malawi|Malaysia|Mali|Mauritania|Mexico|Moldova|Mongolia|Montenegro|Morocco|Mozambique|Myanmar|N. Cyprus|Namibia|Nepal|Netherlands|New Caledonia|New Zealand|Nicaragua|Niger|Nigeria|North Korea|North Macedonia|Norway|Oman|Pakistan|Palestine|Panama|Papua New Guinea|Paraguay|Peru|Philippines|Poland|Portugal|Puerto Rico|Qatar|Romania|Russia|Rwanda|S. Sudan|Saudi Arabia|Senegal|Serbia|Sierra Leone|Slovakia|Slovenia|Solomon Is.|Somalia|Somaliland|South Africa|South Korea|Spain|Sri Lanka|Sudan|Suriname|Sweden|Switzerland|Syria|Taiwan|Tajikistan|Tanzania|Thailand|Timor-Leste|Togo|Trinidad and Tobago|Tunisia|Turkey|Turkmenistan|Uganda|Ukraine|United Arab Emirates|United Kingdom|United States of America|Uruguay|Uzbekistan|Vanuatu|Venezuela|Vietnam|W. Sahara|Yemen|Zambia|Zimbabwe|eSwatini'
).split('|');

export const BUILTIN_MAP_REGION_SETS: Readonly<Record<'china' | 'world', ReadonlySet<string>>> = {
  china: new Set(CHINA_MAP_REGIONS),
  world: new Set(WORLD_MAP_REGIONS),
};
