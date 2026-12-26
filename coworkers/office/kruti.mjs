/**
 * Turns Hindi typed in the old Kruti Dev font into real Hindi letters. Taken over whole from KovaPDF/krutidev-unicode, commit 92613697
 * (github.com/KovaPDF/krutidev-unicode), only put into one file. Do not change it here. Our own part is old-hindi.mjs.
 *
 * MIT License
 *
 * Copyright (c) 2026 KovaPDF
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
// engine/hindi/krutiMap.ts
var M_I = "";
var M_I_AN = "";
var M_REPH = "";
var M_HALF = "";
var HALANT = "्";
var NUKTA = "़";
var H = M_HALF;
var K_FULL = {
  d: "क",
  x: "ग",
  "Ä": "घ",
  "³": "ङ",
  p: "च",
  N: "छ",
  t: "ज",
  ">": "झ",
  "¥": "ञ",
  V: "ट",
  B: "ठ",
  M: "ड",
  "<": "ढ",
  r: "त",
  n: "द",
  u: "न",
  i: "प",
  Q: "फ",
  c: "ब",
  e: "म",
  ";": "य",
  j: "र",
  y: "ल",
  G: "ळ",
  o: "व",
  l: "स",
  g: "ह",
  "Ò": "भ"
  // Ò  UNVERIFIED (de-facto table)
};
var K_HALF = {
  D: "क",
  "[": "ख",
  X: "ग",
  "?": "घ",
  P: "च",
  T: "ज",
  "÷": "झ",
  "Ö": "झ",
  ".": "ण",
  R: "त",
  F: "थ",
  "/": "ध",
  "è": "ध",
  "Ë": "ध",
  U: "न",
  I: "प",
  "¶": "फ",
  C: "ब",
  H: "भ",
  E: "म",
  "¸": "य",
  Y: "ल",
  O: "व",
  "'": "श",
  "Ü": "श",
  '"': "ष",
  L: "स",
  "º": "ह",
  // Word AutoCorrect turns ' and " into curly quotes; the font draws
  // ‘ ’ as ष् and “ ” as श् (checked by rendering, research 1.7)
  "‘": "ष",
  "’": "ष",
  "“": "श",
  "”": "श",
  // half ligatures
  "{": "क्ष",
  "Ù": "त्त",
  "Ÿ": "त्त",
  "«": "त्र",
  "™": "न्न"
};
var K_LIG = {
  K: "ज्ञ",
  J: "श्र",
  "=": "त्र",
  ")": "द्ध",
  "|": "द्य",
  "}": "द्व",
  "ô": "क्क",
  // ô
  "ä": "क्त",
  // ä
  "Ø": "क्र",
  // Ø
  "ç": "प्र",
  // ç
  "Á": "प्र",
  // Á  UNVERIFIED
  "Ý": "फ्र",
  // Ý
  "æ": "द्र",
  // æ
  "í": "द्द",
  // í
  "Ì": "द्द",
  // Ì  UNVERIFIED
  "ê": "ट्ट",
  // ê
  "Í": "ट्ट",
  // Í  UNVERIFIED
  "ë": "ट्ठ",
  // ë
  "Î": "ट्ठ",
  // Î  UNVERIFIED
  "ì": "ड्ड",
  // ì
  "Ï": "ड्ड",
  // Ï  UNVERIFIED
  "ï": "ड्ढ",
  // ï
  "Ô": "ड्ढ",
  // Ô  UNVERIFIED
  "é": "न्न",
  // é
  "à": "ह्न",
  // à
  "á": "ह्य",
  // á
  "ã": "ह्म",
  // ã
  "â": "हृ",
  // â
  "Ñ": "कृ",
  // Ñ  UNVERIFIED
  "#": "रु",
  ":": "रू",
  // second halves (phala) that join the previous consonant
  z: "्र",
  "ª": "्र",
  // ª (after ट ड छ ढ)
  "î": "्य",
  // î (after ट ठ ड ढ छ)  UNVERIFIED
  "Ó": "्य"
  // Ó  UNVERIFIED
};
var K_VOWELS = {
  v: "अ",
  vk: "आ",
  b: "इ",
  bZ: "ई",
  "Ã": "ई",
  "b±": "ईं",
  m: "उ",
  "Å": "ऊ",
  _: "ऋ",
  ",": "ए",
  ",s": "ऐ",
  vks: "ओ",
  vkS: "औ",
  vkW: "ऑ",
  "v‚": "ऑ",
  ",W": "ऍ"
};
var K_SIGNS = {
  k: "ा",
  f: M_I,
  h: "ी",
  q: "ु",
  w: "ू",
  "`": "ृ",
  s: "े",
  S: "ै",
  ks: "ो",
  kS: "ौ",
  W: "ॅ",
  "‚": "ॉ",
  a: "ं",
  "¡": "ँ",
  Z: M_REPH,
  "~": HALANT,
  "+": NUKTA,
  // composites (rendered: Æ Ç È ±)
  "Æ": "र्" + M_I,
  // Æ = reph + ि on the FOLLOWING cluster
  "É": "र्" + M_I_AN,
  // É = reph + िं on the following cluster  UNVERIFIED
  "Ç": M_I_AN,
  // Ç = िं
  "È": "ीं",
  // È
  "±": M_REPH + "ं",
  // ± = reph + ं
  "Ê": "ी" + M_REPH
  // Ê = ी + reph  UNVERIFIED
};
var K_OTHER = {
  "å": "०",
  "ƒ": "१",
  "„": "२",
  "…": "३",
  "†": "४",
  "‡": "५",
  "ˆ": "६",
  "‰": "७",
  "Š": "८",
  "‹": "९",
  A: "।",
  AA: "॥",
  "-": ".",
  "&": "-",
  "]": ",",
  "\\": "?",
  "(": ";",
  "@": "/",
  "¼": "(",
  "½": ")",
  "¿": "{",
  "À": "}",
  "¾": "=",
  "^": "‘",
  "*": "’",
  "Þ": "“",
  "ß": "”",
  "·": "ऽ",
  "•": "ऽ",
  "∙": "ऽ",
  "Œ": "॰",
  "ñ": "॰"
};
function buildKrutiToUnicode() {
  const m = /* @__PURE__ */ new Map();
  for (const [k, v] of Object.entries(K_FULL)) m.set(k, v);
  for (const [k, v] of Object.entries(K_HALF)) {
    m.set(k, v + H);
    m.set(k + "k", v);
  }
  for (const [k, v] of Object.entries(K_LIG)) m.set(k, v);
  for (const [k, v] of Object.entries(K_VOWELS)) m.set(k, v);
  for (const [k, v] of Object.entries(K_SIGNS)) m.set(k, v);
  for (const [k, v] of Object.entries(K_OTHER)) m.set(k, v);
  return m;
}
var CP1252_C1 = [
  "€",
  "",
  "‚",
  "ƒ",
  "„",
  "…",
  "†",
  "‡",
  "ˆ",
  "‰",
  "Š",
  "‹",
  "Œ",
  "",
  "Ž",
  "",
  "",
  "‘",
  "’",
  "“",
  "”",
  "•",
  "–",
  "—",
  "˜",
  "™",
  "š",
  "›",
  "œ",
  "",
  "ž",
  "Ÿ"
];
var COLON_LABELS = "विषय संदर्भ सन्दर्भ दिनांक दिनाँक क्रमांक नोट टीप उदाहरण प्रेषक प्रेषित नाम पद स्थान समय आदेश निवेदन निवास अनुलग्नक संलग्नक संलग्न फोन फ़ोन मोबाइल ईमेल पिन कोड लिंग आयु धर्म वर्ग उत्तर प्रश्न हस्ताक्षर कुल योग शुल्क दर मूल्य रकम भुगतान बैंक स्रोत माध्यम उद्देश्य शीर्षक नियम अनुच्छेद पृष्ठ भाग खंड खण्ड अध्याय प्रपत्र प्रारूप तारीख वार दिन माह महीना वर्ष सत्र पता पत्र पत्रांक क्र सं संख्या जिला तहसील ग्राम राज्य देश विभाग कार्यालय निर्णय परिणाम कारण विवरण टिप्पणी सूचना अवधि स्थिति शाखा खाता खाताधारक".split(" ");
var KRUTI_FONT_NAMES = [
  "Kruti Dev 010",
  "KrutiDev010",
  "Kruti_Dev_010",
  "Kruti-Dev-010",
  "Kruti Dev010",
  "KrutiDev 010",
  "KRDEV010",
  "Kruti Dev 010 Bold",
  "KrutiDev010-Bold",
  "KrutiDev010,Bold"
];

// engine/bangla/englishWords.ts
var EN_WORDS = (
  // function words, pronouns, auxiliaries
  "a about above across after again against ago all almost alone along already also although always am among an and another any anybody anyone anything anyway anywhere are around as at away back be because been before behind being below beside besides between beyond both but by can cannot could did do does doing done down during each either else enough even ever every everybody everyone everything everywhere except few for from further had has have having he her here hers herself him himself his how however i if in inside instead into is it its itself just least less like many may me might mine more most much must my myself near neither never no nobody none nor not nothing now of off often on once one only onto or other others otherwise our ours ourselves out outside over own per perhaps please quite rather same several shall she should since so some somebody someone something sometimes somewhere soon still such than that the their theirs them themselves then there therefore these they this those though through throughout thus till to together too toward towards under unless until up upon us very via was we well were what whatever when whenever where wherever whether which while who whoever whole whom whose why will with within without would yes yet you your yours yourself yourselves ate awoke became began begun bent bet bit bitten blew blown bore born bought bound bred broke broken brought built burnt burst caught chose chosen clung came cost crept cut dealt dug dove drew drawn dreamt drank drunk drove driven eaten fell fallen fed felt fought found fled flew flown forbade forbidden forgot forgotten forgave forgiven froze frozen gave given went gone got gotten grew grown hung heard hid hidden hit held hurt kept knelt knew known laid led leant leapt learnt left lent let lay lain lit lost made meant met mistook paid proved put quit read rode ridden rang rung rose risen ran said saw seen sought sold sent set shook shaken shed shone shot showed shown shrank shut sang sung sank sunk sat slept slid spoke spoken sped spent spun spat split spread sprang stood stole stolen stuck stung struck strove swore sworn swept swam swum swung took taken taught tore torn told thought threw thrown understood undertook woke woken wore worn wove won wound wrote written children men women people feet teeth geese mice data criteria phenomena media analyses ability able abroad absence absent absolute absolutely absorb abstract abuse academic academy accept acceptable acceptance access accessible accident accommodation accompany accomplish accord accordance according account accountant accounting accuracy accurate accuse achieve achievement acid acknowledge acquire acquisition acre act action active activity actor actress actual actually adapt add addition additional address adequate adjust adjustment administration administrative administrator admire admission admit adopt adult advance advanced advantage adventure advertise advertisement advertising advice advise adviser advisor advocate affair affect afford afraid afternoon afterwards age agency agenda agent aggressive agree agreement agricultural agriculture ahead aid aim air aircraft airline airport alarm album alcohol alert alike alive allocate allocation allow allowance ally alongside alter alternative amazing ambassador ambition ambulance amend amendment amount amuse analysis analyst analyze analyse ancient anger angle angry animal annex announce announcement annual answer anticipate anxiety anxious apart apartment apologize apology apparent apparently appeal appear appearance appendix apple applicant application apply appoint appointment appreciate approach appropriate approval approve approximately april architect architecture area argue argument arise arm armed army arrange arrangement arrest arrival arrive arrow art article artificial artist artistic ask aspect assault assembly assess assessment asset assign assignment assist assistance assistant associate association assume assumption assure atmosphere attach attachment attack attempt attend attendance attention attitude attorney attract attraction attractive audience audio audit auditor august aunt author authority authorize auto automatic automatically autumn availability available average avoid award aware awareness awful baby bachelor background backup bad badly bag bake balance ball ban band bank banker banking bar barrier base baseball based basic basically basis basket bath bathroom battery battle bay beach bean bear beat beautiful beauty become bed bedroom beer beg begin beginning behalf behave behavior behaviour belief believe bell belong beloved belt bench beneficial beneficiary benefit best bet better bicycle bid big bike bill billion bin biology bird birth birthday bit bite bitter black blade blame blank blind block blog blood blow blue board boat body boil bold bomb bond bone bonus book booking boost boot border bored boring borrow boss both bother bottle bottom bounce boundary bowl box boy brain branch brand brave bread break breakfast breast breath breathe brick bridge brief briefly bright brilliant bring broad broadcast brother brown brush budget buffer bug build builder building bulk bullet bunch burden bureau burn bus bush business businessman busy butter button buy buyer cab cabin cabinet cable cafe cake calculate calculation calculator calendar call calm camera camp campaign campus cancel cancer candidate candle cap capable capacity capital captain capture car carbon card care career careful carefully carpet carry cart cartoon case cash cast casual cat catalog catalogue catch category cattle cause caution cease ceiling celebrate celebration cell cellphone center centre central century ceremony certain certainly certificate certification certify chain chair chairman chairperson challenge chamber champion championship chance change channel chapter character characteristic charge charity chart charter chase chat cheap check checklist cheek cheese chemical chemistry cheque chest chicken chief child childhood chip chocolate choice choose church cigarette cinema circle circular circumstance citizen citizenship city civil civilian claim clarify class classic classical classification classify classroom clean clear clearly clerk clever click client climate climb clinic clinical clock close closely clothes clothing cloud club clue cluster coach coal coast coat code coffee cognitive cold collaborate collapse colleague collect collection collective collector college colonel colony color colour column combat combination combine come comedy comfort comfortable command commander comment commerce commercial commission commissioner commit commitment committee commodity common commonly communicate communication community company comparable compare comparison compensation compete competent competition competitive competitor compile complain complaint complete completely completion complex compliance complicated comply component compose composition compound comprehensive comprise compromise compulsory computer computing concentrate concentration concept concern concerned concert conclude conclusion concrete condition conduct conference confidence confident confidential confirm confirmation conflict confuse confusion congratulate congress connect connection conscious consent consequence consequently conservation conservative consider considerable consideration consist consistent constant constantly constitute constitution constitutional construct construction consult consultant consultation consume consumer consumption contact contain container contemporary content contest context continent continue continuous contract contractor contrast contribute contribution control controller controversial convenient convention conventional conversation conversion convert convince cook cookie cool cooperate cooperation cooperative coordinate coordinator cope copy copyright core corner corporate corporation correct correction correctly correspond correspondence cost cotton cough council councillor counsel counselor count counter country county couple courage course court cousin cover coverage cow crack craft crash crazy cream create creation creative creature credit crew crime criminal crisis critical criticism criticize crop cross crowd crucial cry cultural culture cup cure curious currency current currently curriculum custom customer customs cut cycle dad daily damage dance danger dangerous dare dark data database date daughter day dead deadline deal dealer dear death debate debt decade december decent decide decision declaration declare decline decrease dedicate deep deeply default defeat defence defend defense deficit define definitely definition degree delay delegate delegation delete deliberately delicate delight deliver delivery demand democracy democratic demonstrate demonstration deny department departure depend dependent deposit depth deputy derive describe description desert deserve design designer desire desk desktop despite destination destroy destruction detail detailed detect detection determination determine develop developer development device devote diagram dial dialog dialogue diary dictionary die diet differ difference different differently difficult difficulty dig digital dimension dinner direct direction directly director directory dirty disability disabled disadvantage disagree disappear disaster discipline discount discover discovery discuss discussion disease dish dismiss disorder display dispose disposal dispute distance distinct distinction distinguish distribute distribution district disturb diverse divide division divorce doctor doctorate document documentation dog dollar domain domestic dominant donate donation donor door dose double doubt download dozen draft drag drama dramatic draw drawing dream dress drink drive driver drop drug dry due dull duplicate duration during dust duty dynamic eager ear early earn earnings earth ease easily east eastern easy eat economic economics economy edge edit edition editor editorial educate educated education educational effect effective effectively efficiency efficient effort egg eight eighteen eighty elderly elect election electric electrical electricity electronic electronics element elementary elephant eleven eligible eligibility eliminate email embassy emerge emergency emotion emotional emphasis emphasize empire employ employee employer employment empty enable encounter encourage end ending enemy energy enforce enforcement engage engagement engine engineer engineering english enhance enjoy enormous enquiry ensure enter enterprise entertainment enthusiasm entire entirely entitle entity entrance entry envelope environment environmental episode equal equally equipment equivalent era error escape especially essay essential establish establishment estate estimate ethnic evaluate evaluation evening event eventually evidence evil exact exactly exam examination examine example exceed excellent exception exchange excite excited exciting exclude exclusive excuse execute execution executive exercise exhibition exist existence existing exit expand expansion expect expectation expenditure expense expensive experience experiment expert expertise explain explanation explore export expose exposure express expression extend extension extensive extent external extra extract extraordinary extreme extremely eye face facebook facility fact factor factory faculty fail failure fair fairly faith fall false familiar family famous fan fancy far farm farmer fashion fast fat father fault favor favour favorite favourite fear feature february federal fee feed feedback feel feeling fellow female fence festival fever few fiction field fifteen fifth fifty fight fighter figure file fill film filter final finally finance financial find finding fine finger finish fire firm first fiscal fish fit five fix fixed flag flat flexible flight float flood floor flow flower fly focus fold folder folk follow following food foot football force foreign forest forever forget forgive fork form formal format former formula forth fortune forum forward foundation founder four fourteen fourth fraction frame framework free freedom freeze frequency frequent frequently fresh friday fridge friend friendly friendship front fruit fuel full fully fun function fund fundamental funding funeral funny furniture future gain gallery game gap garage garden gas gate gather gazette gear gender general generally generate generation generous gentle gentleman genuine geography get ghost giant gift girl give glad glass global glove go goal god gold golden golf good goods govern governance government governor grab grade gradually graduate graduation grain grand grandfather grandmother grant graph graphic graphics grass grateful grave great green greet grey gray grocery gross ground group grow growth guarantee guard guess guest guidance guide guideline guilty guitar gun guy habit hair half hall hand handle handling hang happen happy hard hardly hardware harm hat hate head headline headquarters health healthy hear hearing heart heat heaven heavy height hello help helpful hence heritage hero hesitate hi hide high highlight highly highway hill hire historic historical history hold holder holiday hollow holy home homework honest honey honor honour hope horizon horrible horse hospital host hot hotel hour house household housing huge human humor hundred hunger hungry hunt hurry husband hydrogen ice icon idea ideal identical identification identify identity ignore ill illegal illness illustrate image imagination imagine immediate immediately immigrant immigration impact implement implementation implication imply import importance important impose impossible impress impression impressive improve improvement incentive inch incident include including income incorporate increase increasingly incredible indeed independence independent index indicate indication indicator individual indoor industrial industry inevitable infant infection inflation influence inform informal information infrastructure ingredient initial initially initiative injury inner innocent innovation input inquiry insert insist inspect inspection inspector install installation instance instant institute institution institutional instruction instructor instrument insurance intellectual intelligence intelligent intend intense intention interaction interest interested interesting interface interim internal international internet interpret interpretation interval intervention interview introduce introduction invest investigate investigation investment investor invitation invite invoice involve involvement iron island issue item jacket jail january job join joint joke journal journalist journey joy judge judgment judgement juice july jump june junior jury justice justify keen keep key keyboard kick kid kill kind king kiss kit kitchen knee knife knock know knowledge lab label labor labour laboratory lack lady lake land landscape language laptop large largely last late later latest latter laugh launch law lawyer lay layer layout lazy lead leader leadership leading leaf league lean learn learning lease leave lecture lecturer left leg legacy legal legislation leisure lemon lend length lesson letter level liability liberal library licence license lid lie life lifestyle lift light likely limit limitation limited line link lip liquid list listen literacy literally literature little live lively living load loan local locate location lock log login logo logout lonely long look loose lord lose loss lot loud love lovely lover low lower loyal luck lucky lunch lung luxury machine mad magazine magic mail main mainly maintain maintenance major majority make maker male mall man manage management manager mandatory manner manual manufacture manufacturer manufacturing map march margin mark marker market marketing marriage married marry mass massive master match mate material mathematics maths matter maximum maybe mayor meal mean meaning means meanwhile measure measurement meat mechanism medal medical medicine medium meet meeting member membership memo memorandum memory mental mention menu mercy mere merely merge merit message metal meter method metre middle midnight might mild mile military milk million mind minimum minister ministry minor minority minute miracle mirror miss missing mission mistake mix mixed mixture mobile mode model modem moderate modern modify module mom moment monday money monitor month monthly mood moon moral morning mortgage mother motion motivate motivation motor mount mountain mouse mouth move movement movie moving mrs ms mr multiple municipal murder muscle museum music musical muslim mutual mystery nail naked name narrow nation national nationality native natural naturally nature navy nearby nearly neat necessarily necessary neck need negative negotiate negotiation neighbor neighbour neighborhood nephew nerve nervous net network neutral new newly news newspaper next nice niece night nine nineteen ninety noise noisy nominate nomination nominee non normal normally north northern nose note notebook notice notification notify novel november number numerous nurse nursery nut object objection objective obligation observation observe obtain obvious obviously occasion occasionally occupation occupy occur ocean october odd offence offense offer office officer official offline oil okay ok old online open opening operate operation operational operator opinion opponent opportunity oppose opposite opposition option optional orange order ordinary organ organic organisation organise organization organize orientation origin original originally outcome outdoor outline output outstanding overall overcome overseas overtime owe owner ownership oxygen pace pack package page pain paint painting pair palace pale panel panic paper paragraph parent park parking parliament part participant participate participation particular particularly partly partner partnership party pass passage passenger passion passport password past patch path patience patient pattern pause pay payable payment peace peaceful peak pen penalty pencil pending pension percent percentage perfect perfectly perform performance period permanent permission permit person personal personally personnel perspective persuade pet petition petrol phase philosophy phone photo photograph photographer phrase physical physically physician physics piano pick picture pie piece pig pile pilot pin pink pipe pitch pity place plain plan plane planet planning plant plastic plate platform play player pleasant pleased pleasure pledge plenty plot plus pocket poem poet poetry point police policy polite political politician politics poll pollution pool poor pop popular population port portal portfolio portion position positive possess possession possibility possible possibly post postal poster postpone pot potato potential pound pour poverty powder power powerful practical practice practise praise pray prayer precise precisely predict prefer preference pregnant preliminary premier premises premium preparation prepare prescribe presence present presentation preserve president press pressure presume pretend pretty prevent prevention previous previously price pride priest primary prime prince princess principal principle print printer printing prior priority prison prisoner privacy private privilege prize probably problem procedure proceed proceeding process processing produce producer product production productive profession professional professor profile profit program programme programming progress prohibit project promise promote promotion prompt proof proper properly property proportion proposal propose prosecution prospect protect protection protest proud prove provide provided provider province provision public publication publicity publish publisher pull punish punishment pupil purchase pure purple purpose pursue push qualification qualified qualify quality quantity quarter queen query question questionnaire queue quick quickly quiet quote race racial radio rail railway rain raise range rank rapid rapidly rare rarely rate ratio raw reach react reaction reader reading ready real realistic reality realize realise really reason reasonable recall receipt receive receiver recent recently reception recipient recognition recognize recommend recommendation record recording recover recovery recruit recruitment red reduce reduction redundant refer referee reference reflect reform refugee refund refuse regard regarding region regional register registered registrar registration regret regular regularly regulate regulation reject relate related relation relationship relative relatively relax release relevant reliable relief relieve religion religious reluctant rely remain remaining remark remarkable remember remind reminder remote removal remove renew renewal rent repair repeat replace replacement reply report reporter represent representation representative republic reputation request require requirement rescue research researcher reservation reserve resident residential resign resignation resist resistance resolution resolve resort resource respect respective respectively respond response responsibility responsible rest restaurant restore restrict restriction result retail retain retire retired retirement return reveal revenue reverse review revise revision revolution reward rice rich rid ride right ring rise risk river road rock role roll romantic roof room root rope rough round route routine row royal rub rubbish rude ruin rule ruler rumour run rural rush sad safe safety sake salary sale salt sample sanction sand satellite satisfaction satisfied satisfy saturday sauce save saving savings say scale scan scanner scenario scene schedule scheme scholar scholarship school science scientific scientist scope score screen script sea seal search season seat second secondary secret secretary section sector secure security see seed seek seem segment seize select selection self sell seller seminar senate senator send senior sense sensitive sentence separate separately september sequence series serious seriously servant serve server service session settle settlement seven seventeen seventy severe sex sexual shade shadow shake shall shape share shareholder sharp sheet shelf shell shelter shift shine ship shirt shock shoe shoot shop shopping shore short shortly shot shoulder shout show shower shut sick side sight sign signal signature significance significant significantly signed silence silent silk silly silver similar similarly simple simply sing singer single sink sir sister site situation six sixteen sixty size skill skin sky sleep slide slight slightly slip slow slowly small smart smell smile smoke smooth snake snow social society soft software soil soldier sole solid solution solve son song sophisticated sorry sort soul sound soup source south southern space spare speak speaker special specialist specific specifically specify speech speed spell spend spirit spiritual split sponsor sport spot spread spring square stable staff stage stair stake stamp stand standard star start state statement station statistic statistics status stay steady steal steel step stick stock stomach stone stop storage store storm story straight strange stranger strategic strategy stream street strength strengthen stress stretch strict strike string strip stroke strong strongly structure struggle student studio study stuff stupid style subject submission submit subscribe subscription subsequent subsidy substance substantial succeed success successful successfully sudden suddenly suffer sufficient sugar suggest suggestion suit suitable sum summary summer summit sun sunday super superior supervise supervision supervisor supply support supporter suppose supreme sure surely surface surgery surname surplus surprise surprised surround surrounding survey survival survive suspect suspend suspension sustainable swear sweet swim switch symbol sympathy symptom system systematic table tablet tackle tag tail take tale talent talk tall tank tap tape target task taste tax taxi tea teach teacher teaching team tear technical technique technology teen telephone television tell temperature temple temporary tend tendency tender tennis tension tent term terminal terrible territory terror terrorist test testing text textbook thank thanks theatre theater theme theory therapy thick thief thin thing think third thirsty thirteen thirty thought thousand thread threat threaten three throat throw thursday ticket tidy tie tight time timetable tiny tip tired title today toe toilet tomorrow tone tongue tonight tool tooth top topic total totally touch tough tour tourism tourist towel tower town toy trace track trade trader trading tradition traditional traffic tragedy train trainee trainer training transaction transfer transform transition translate translation transmit transparent transport transportation trap travel treasure treasurer treasury treat treatment treaty tree tremendous trend trial tribe trick trip troop trouble truck true truly trust trustee truth try tube tuesday tune turn tutor twelve twenty twice twin two type typical typically tyre ugly ultimate ultimately umbrella unable uncle uncomfortable understand understanding unemployed unemployment unexpected unfair unfortunately uniform union unique unit unite united unity universal universe university unknown unlike unlikely unusual update upgrade upload upper upset upstairs urban urge urgent usage use used useful user usual usually utility vacancy vacation valid validity valley valuable value van variable variation variety various vary vast vegetable vehicle venture venue verify version versus vessel veteran via victim victory video view viewer village violence violent virtual virus visa visible vision visit visitor visual vital voice volume voluntary volunteer vote voter voucher wage wait waiter wake walk wall wallet want war warm warn warning warranty wash waste watch water wave way weak wealth weapon wear weather web website wedding wednesday week weekend weekly weigh weight weird welcome welfare west western wet wheel whereas white wide widely wife wild willing win wind window wine wing winner winter wire wise wish withdraw withdrawal witness woman wonder wonderful wood wooden word work worker working workplace workshop world worried worry worse worst worth worthy wound wrap write writer writing wrong yard yeah year yearly yellow yesterday young youth zero zone zoom about account acrobat add adobe admin agent ai ajax alt android api app apps apple archive attachment audio avro backup bangla bangladesh bar barcode beta bijoy bing bit bkash blackberry blog blogger bluetooth bold bookmark boot bootstrap brac broadband browser bug bullet byte cache camera canva captcha cc checkbox chrome chromebook click clipboard cloud cmd codec comma compress compressed compression config configure console converter cookie cpu crop css csv ctrl cursor cyber dashboard debug decrypt delete desktop dialog dhaka digital docs docx domain dot dotnet download dpi drive dropbox dropdown dvd ebook ecommerce edge edit editor email emoji encrypt encryption enter error esc ethernet excel exe export extension facebook fax feed file filename filter firefox firewall flash folder font footer format forum frame freeware gallery gb gif github gmail google gps grameenphone graphics grid gui hack hacker hashtag header helpline homepage host hosting hotline html http https huawei hyperlink icon ict ieee imo inbox indesign index install instagram internet intranet ios ip iphone ipad italic java javascript jpeg jpg js json kb kernel keyboard keyword kindle kova kovapdf laptop layout lenovo linkedin linux localhost login logout mac macbook macos malware margin mb media megabyte menu merge messenger meta microsoft modem monitor motherboard mouse mozilla mp mpeg ms msword multimedia mysql nagad netflix netbook newsletter nikosh nokia notepad notepadplus nvidia ocr office offline onedrive online opera oppo oracle orientation outlook overlay pagination paint password paste patch pathao payoneer paypal pc pdf pdfs pen pendrive photoshop php pixel pixels playstore plugin png podcast popup portal portrait powerpoint ppt pptx preview printer processor profile programmer proxy publisher python qr query ram realme redo refresh register reload remote render reset resize resolution restore robi rom rotate router rss safari samsung sans scan scanner screenshot scroll sdk sd search selfie seo serif server setup sharepoint shortcut sidebar signin signout signup sim sitemap skype slack slideshow sms smartphone snapchat software spam spreadsheet sql ssd ssl startup storage submit subtitle sutonny sutonnymj symbian sync tab tablet tag taskbar teams telegram teletalk template terminal textbox thumbnail tiff tiktok timeline toolbar toolkit touchpad tweet twitter txt typeface typing ubuntu uber undo unicode uninstall unlock unzip upazila upload url usb username utf ux ui validate vector verify viber video vimeo virus vivo vpn walton wallpaper web webcam webinar webmail webpage webp website whatsapp widget wifi wiki wikipedia windows wireless wizard word wordpress workbook worksheet www xiaomi xls xlsx xml yahoo youtube zip abandon abbey absorb abundant academy accent accessory accidental acclaim accustomed ache acquaint acre acting adapter addict adjacent admiral adolescent adore adorable adverse aerial affection affordable afloat agile aging agony ahead aide aisle alarm alias alien align alley allergy alliance alligator alphabet altar alumni amateur amber ambiguous ample anchor ankle anniversary annoy antenna anthem antique anybody apron aquarium arch arena armour armor arrogant arrow artwork ash ashamed aside asleep assemble assert asthma astonish astronaut athlete atom attic auction aunt autograph avenue avocado await awake awkward axe axis bacon badge bait bakery balcony bald ballet balloon ballot bamboo banana bandage bang banner banquet bare bargain bark barn barrel basin bat batch bathe bead beak beam beard beast bee beef beetle beggar belly berry bias bible bid billion bin bingo biscuit blanket blast blaze bleed blend bless blink bliss blossom blouse blunt blur blush boast bold bolt bomb bonnet boom booth bore borrow bosom bottle boulder bow bowel brace bracelet bracket brake bran brass bravery breed breeze brew bribe bride brisk broom brow bruise brutal bubble bucket buckle bud buddy bulb bull bullet bump bundle burger burglar burst butcher butterfly buzz cabbage cactus cage calf calorie camel canal canoe canvas canyon cape carbon cargo carrot carve castle catalogue cattle cave cedar celery cellar cement cemetery cereal chalk chant chaos chapel charm chef cherry chess chew chick chill chimney chin chip chop chord chore chorus cider cinnamon circus citrus clam clap clay cliff clinic cloak clog closet clown clumsy coach coconut coil coin collar comb comet comic compass comrade cone copper coral cord cork corn cosy cottage couch coward cozy crab cradle cramp crane crate crawl crayon creek crib cricket crisp crocodile crook crow crown crumb crust crystal cub cuckoo cucumber cupboard curl curtain curve cushion dagger dairy daisy dam damp dawn deaf debris decay deck deer delta den dentist deputy desert dessert dew diamond diaper dice dinosaur dirt ditch dive dizzy dock doll dolphin dome donkey doom dough dove drain drawer drift drill drip drown drum duck dumb dump dune dusk dwarf eagle earring earthquake echo eel elbow elegant elf embrace emerald engage envy erase erupt evergreen exhaust fable fairy falcon fame fang farewell feast feather fern ferry fetch fiber fibre fig finch fireworks fist flame flap flash flask flavor flavour flea flee flesh flip flock flour flute foam fog foil forehead fossil fountain fox fragile fragrance frog frost frown fudge fur fuss gadget gallon gamble garlic gasp gaze gem germ giggle ginger giraffe glacier glance glare glide glimpse glitter globe gloom glory glow glue goat goose gorilla gossip gown grace grape grasp grasshopper gravel gravy grease greed grief grill grin grind grip groan groom growl grumble guava gulf gum gust gutter hail hammer hamster handkerchief handsome harbor harbour hare harvest haste hatch hawk hay hazard haze hedge heel hen herb herd hermit hiccup hike hinge hip hippo hive hobby hoe hog hood hoof hook hoop hop horn hose hug hum hump hut hymn igloo illusion imitate inherit ink insect itch ivory jaguar jam jar jaw jazz jealous jeans jelly jewel jewelry jog jolly jungle kangaroo kettle kidney kite kitten knight knit knob knot koala ladder ladle lamb lamp lance lantern lap lark laundry lava lawn leak leap leash leather ledge leek lens leopard lettuce lever lily limb limp linen lion lipstick lizard llama lobster locker locust lollipop loop lotion lotus lump lung lure lush lyric magnet maid mailbox mammal mane mango mansion maple marble mare marsh mask mast mat mattress maze meadow melody melon mermaid mess meteor mice microwave mint mist mitten moan mob mock mold mole monk monkey monster moose mop moss moth motto mould mound mow mud mug mule mumble mural mushroom mustard mutter muzzle napkin nectar needle nest net nibble nickel noodle noon nostril nugget nun oak oar oath oatmeal octopus olive omelet onion orbit orchard orchestra orchid ostrich otter oven owl ox oyster paddle padlock pail palm pancake panda pants papaya parade parrot pasta pastry paw pea peach peacock peanut pear pearl pebble pedal peel pelican penguin pepper perfume pest petal pickle pigeon pillow pine pineapple pirate pistol plank plum plumber pole pond pony poodle popcorn porch porridge possum potter pouch prawn prism prune puddle puff pulse pump pumpkin punch puppet puppy purse puzzle python quack quail quilt rabbit raccoon radish raft rag rake ranch rash rat rattle raven razor reef reindeer rhino rhyme rib ribbon riddle rifle rim ripe ripple roar robe robin rocket rod rodent rooster rose rot rug rust saddle sail salad salmon sandal sardine satin saucer sausage saw scarf scissors scold scoop scooter scorpion scramble scrap scratch scream screw scrub seagull seal seaweed shark shawl sheep shepherd shield shiver shrimp shrub shrug sieve silk sip siren skate skeleton sketch ski skirt skull skunk sled sleeve slice slipper slope slot sloth slug slum smash snack snail sneeze sniff snore snout soap sock sofa soldier soup spade spark sparrow spear spice spider spike spinach spine spit sponge spoon squash squeeze squid squirrel stable stack stag stain stake stall stapler starch statue steam stem stew sting stir stool stork stove straw strawberry stripe stroll stump suitcase sunflower swamp swan sweater sweat swing sword syrup tadpole tangle tar teapot teddy telescope thorn thumb thunder tiger tile timber toad toast toffee tomato tortoise towel trail tram trolley trophy trousers trumpet trunk tulip tummy turkey turtle tusk twig udder unicorn utensil valve vase velvet vest vine vinegar violin vulture waddle wagon waist walnut walrus wand wardrobe wasp waterfall wax weasel weave web wheat whale whip whisker whisper whistle wick wig windmill wolf worm wrist yacht yak yarn yawn yogurt yolk zebra zipper able accept add admit afford agree allow answer appear apply argue arrange arrive ask attack avoid bake bathe beg behave belong bend blame bless boil bomb book bore borrow bounce bow box brake branch breathe brush bump burn bury buzz calculate call camp care carry cause challenge change charge chase cheat check cheer chew choke chop claim clap clean clear clip close coach collect comb command complain complete concentrate concern confess confuse connect consider contain continue copy correct cough count cover crack crash crawl cross crush cry cure curl curve cycle dam damage dance dare decay deceive decide decorate delay delight deliver depend describe desert deserve destroy detect develop disagree disappear disapprove discover dislike divide double doubt drag drain dream dress drip drop drown dry dust earn educate embarrass employ empty encourage end enjoy enter entertain escape examine excite excuse exercise exist expand expect explain explode extend face fade fail fancy fasten fax fear fence fetch file fill film fire fit fix flap flash float flood flow flower fold follow fool force form found frame frighten fry gather gaze glow glue grab grate grease greet grin grip groan guarantee guard guess guide hammer hand handle hang happen harm hate haunt head heal heap heat help hook hop hope hover hug hum hunt hurry identify ignore imagine impress improve include increase influence inform inject injure instruct intend interest interfere interrupt introduce invent invite irritate itch jail jam jog join joke judge juggle jump kick kill kiss kneel knit knock knot label land last laugh launch learn level license lick lie lighten like list listen live load lock long look love manage march mark marry match mate matter measure melt memorise mend mess mine miss mix moan moor mourn move muddle mug multiply murder nail name need nest nod note notice number obey object observe obtain occur offend offer open order overflow owe own pack paddle paint park part pass pause peck pedal peel peep perform permit phone pick pinch pine place plan plant play please plug point poke polish pop possess post pour practise pray preach precede prefer prepare present preserve press pretend prevent prick print produce program promise protect provide pull pump punch puncture punish push question queue race radiate rain raise reach realise receive recognise record reduce reflect refuse regret reign reject rejoice relax release rely remain remember remind remove repair repeat replace reply report reproduce request rescue retire return rhyme rinse risk rob rock roll rot rub ruin rule rush sack sail satisfy save saw scare scatter scold scorch scrape scratch scream screw scribble scrub seal search separate serve settle shade share shave shelter shiver shock shop shrug sigh sign signal sin sip ski skip slap slip slow smash smell smile smoke snatch sneeze sniff snore snow soak soothe sound spare spark sparkle spell spill spoil spot spray sprout squash squeak squeal squeeze stain stamp stare start stay steer step stir stitch stop store strap strengthen stretch strip stroke stuff subtract succeed suck suffer suggest suit supply support suppose surprise surround suspect suspend switch talk tame tap taste tease telephone tempt terrify test thank thaw tick tickle tie time tip tire touch tour tow trace trade train transport trap travel treat tremble trick trip trot trouble trust try tug tumble turn twist type undress unfasten unite unlock unpack untidy use vanish visit wail wait walk wander want warm warn wash waste watch water wave weigh welcome whine whip whirl whisper whistle wink wipe wish wobble wonder work worry wrap wreck wrestle wriggle yawn yell zip zoom absurd accurate active actual adult afraid aggressive alert alive amazing ambitious ancient angry annual anxious apparent appropriate arrogant ashamed asleep attractive automatic available average awake aware awful bad basic beautiful beneficial bitter blank bold boring brave brief bright brilliant broad broken busy calm capable careful careless casual cautious certain charming cheap cheerful chemical chronic civil classic clean clever close cloudy clumsy coastal cold colorful comfortable comic common competent complex confident conscious constant content convenient cool correct cosy costly crazy creative critical crowded crucial cruel cultural curious current cute damp dangerous dark dead deaf dear decent decisive deep defensive delicate delicious dense dependent desperate different difficult digital direct dirty distant divine domestic double dramatic dry due dull dusty eager early eastern easy economic educational effective efficient elderly electric electronic elegant emotional empty endless energetic enormous entire equal essential eternal ethical even evil exact excellent exciting exotic expensive experienced expert explicit extensive external extra extreme fabulous fair faithful false familiar famous fancy fantastic far fast fat fatal favorable fearful federal fierce final financial fine firm fiscal fit flat flexible fluffy fluent foolish foreign formal former fortunate frank free frequent fresh friendly frozen full funny furious future general generous gentle genuine giant glad global gloomy glorious golden gorgeous graceful gradual grand grateful great greedy grim gross guilty handsome happy hard harmful harsh healthy heavy helpful helpless hidden high hollow holy honest hopeful horrible hostile hot huge humble humid hungry idle ill illegal immediate immense important impossible impressive incredible independent industrial inevitable informal initial innocent inner intelligent intense interior internal invisible jealous joint jolly junior just keen kind large late lazy legal lengthy liberal light likely limited liquid little live lively local logical lonely long loose loud lovely low loyal lucky mad magic main major male mature maximum mean medical medium mental mere mild military minimum minor misty mixed modern modest moist moral mutual narrow nasty national native natural naughty near neat necessary negative nervous neutral new nice noble noisy normal notable novel nuclear numerous obvious occasional odd official old open optimistic oral ordinary organic original outdoor overall painful pale parallel partial passive past patient peaceful perfect permanent personal pleasant plain plastic polite political poor popular positive possible potential powerful practical precious precise pregnant present pretty previous primary prime principal prior private professional profound prominent proper proud public pure quick quiet radical random rapid rare raw ready real realistic reasonable recent regular relative relevant reliable religious remarkable remote responsible rich rigid ripe rough round royal rude rural sad safe salty satisfied scared secondary secret secure senior sensible sensitive separate serious severe shallow sharp shiny short shy sick significant silent silly similar simple sincere single slight slim slow small smart smooth soft solar sole solid sore sorry sour spare special specific spicy splendid square stable steady steep sticky stiff still strange strict strong stupid subtle successful sudden sufficient suitable sunny super superb superior sure surprised suspicious sweet swift tall tame tender terrible thick thin thirsty tidy tight tiny tired total tough tragic tremendous tropical true typical ugly ultimate unable uncertain unfair unhappy unique universal unknown unlikely unusual upper upset urban urgent useful useless usual vague valid valuable various vast violent virtual visible visual vital vivid warm weak wealthy weekly weird welcome western wet whole wicked wide wild wise wonderful wooden worried worthy wrong young barisal barishal bogra bogura chittagong chattogram comilla cumilla cox coxs bazar dinajpur faridpur gazipur jessore jashore khulna kushtia mymensingh narayanganj noakhali pabna rajshahi rangpur savar sylhet tangail ltd limited plc inc corp co pvt"
);
var ACRONYMS_LIST = "AC ACC ADB ADC AGM AI AIDS AM API ASEAN ATM AU BA BB BBA BBC BBS BCC BCS BD BDT BEPZA BERC BGB BGMEA BIDA BIWTA BKMEA BMET BNP BOI BPO BRAC BRTA BRTC BSc BSC BSTI BTCL BTRC BTV BUET CA CAB CCTV CD CDC CEO CFO CGPA CID CIF CMM CNG CNN COO COVID CPA CPU CSR CSS CV DC DCCI DESCO DFID DG DGHS DIG DIT DMP DNA DOB DPE DPP DSE DUET DVD EC EEE EIA EPZ EU EVM FAQ FBCCI FBI FCA FDI FIR FOB GB GDP GMT GP GPA GPS GST HR HSC HTML HTTP HTTPS IBA ICAB ICC ICDDR ICT ID IDB IDRA IELTS IFC ILO IMF IMO INGO IOM IP IPO IQ ISBN ISO ISP IT ITC IUT JSC KB KPI KUET LC LED LGED LGRD LLB LLM LPG MA MB MBA MBBS MD MDG MFS MIS MOU MP MPO MSc MSC MTB NASA NATO NBR NDC NEC NGO NHS NID NOC NRB NSI NSU OCR OK OMR OTP PC PDB PDF PDS PhD PHD PIN PKSF PM PMO PPE PPP PPT PR PS PSC PSD PWD QR RAB RAJUK RAM RJSC ROM RMG SAARC SDG SEO SIM SME SMS SOP SSC SSD SSL TIN TOEFL TT TV UAE UCB UGC UK UN UNDP UNESCO UNFPA UNHCR UNICEF UNO URL USA USAID USB USD UV VAT VGD VGF VIP VPN WASA WFP WHO WTO WWW XML ZIP";
var EN_SET = null;
var ACRONYM_SET = null;
function enSet() {
  if (EN_SET === null) {
    EN_SET = new Set(EN_WORDS.split(" ").filter(Boolean));
  }
  return EN_SET;
}
function isKnownAcronym(s) {
  if (ACRONYM_SET === null) ACRONYM_SET = new Set(ACRONYMS_LIST.split(" "));
  return ACRONYM_SET.has(s) || ACRONYM_SET.has(s.toUpperCase());
}
function isEnglishWordForm(lower) {
  const set = enSet();
  const w = lower.replace(/['’]s$/, "").replace(/['’]/g, "");
  if (w.length < 2) return w === "a" || w === "i";
  if (set.has(w)) return true;
  if (w.indexOf("-") > 0) {
    const parts = w.split("-");
    return parts.every((p) => p.length > 0 && (set.has(p) || isEnglishWordForm(p)));
  }
  const tryBase = (b) => b.length >= 2 && (set.has(b) || set.has(b + "e"));
  const undouble = (b) => b.length >= 3 && b[b.length - 1] === b[b.length - 2] ? b.slice(0, -1) : b;
  if (w.endsWith("ies") && tryBase(w.slice(0, -3) + "y")) return true;
  if (w.endsWith("ied") && tryBase(w.slice(0, -3) + "y")) return true;
  if (w.endsWith("es") && tryBase(w.slice(0, -2))) return true;
  if (w.endsWith("s") && !w.endsWith("ss") && set.has(w.slice(0, -1))) return true;
  if (w.endsWith("ed")) {
    const b = w.slice(0, -2);
    if (tryBase(b) || set.has(undouble(b))) return true;
  }
  if (w.endsWith("ing")) {
    const b = w.slice(0, -3);
    if (tryBase(b) || set.has(undouble(b))) return true;
  }
  if (w.endsWith("ers") || w.endsWith("er")) {
    const b = w.endsWith("ers") ? w.slice(0, -3) : w.slice(0, -2);
    if (tryBase(b) || set.has(undouble(b))) return true;
  }
  if (w.endsWith("est")) {
    const b = w.slice(0, -3);
    if (tryBase(b) || set.has(undouble(b))) return true;
  }
  if (w.endsWith("ily") && set.has(w.slice(0, -3) + "y")) return true;
  if (w.endsWith("ly") && tryBase(w.slice(0, -2))) return true;
  if (w.endsWith("ment") && tryBase(w.slice(0, -4))) return true;
  if (w.endsWith("ness") && tryBase(w.slice(0, -4))) return true;
  return false;
}

// engine/hindi/hindiEnglish.ts
var HI_ALPHABET = "^$अआइईउऊऋएऐओऔऑकखगघङचछजझञटठडढणतथदधनपफबभमयरलळवशषसह़ंँः्ािीुूृेैोौॅॉऽ";
var HI_PAIRS_B64 = "/P977//bIAgAAAAAAAAAAAAAlBJ+tyQAgJxwiOl1tgEgAEIgJd5LAgAIAAAUAEEJAAAAhDJqNGQAAAAAAAABgAEAAAABEAAgAAAIAAUQKG0ZAAAAAABCEAQAAAAAAABAgAAAAAAAAARBAAAAAAAQOAQAAGAClHButz3/lwAQAI1EQPwKIgIgvqLL8z8AAAAUCATIjAAAAAAAAAABgAAQAIjwAnweAgAAIASC7CsIAAWEXi3P7yAABJAiAACCBgAAAAABAAgACkAAIEYL8DoJAAGACADIIyAAAAAAtRCvEwAQEIgAQKgCAgACIIQA8CEICAEAyy/r9yEAAAAgtACPggAQAKD3lvwbAkAgIFIL8C+ICIWUGu/rryUghNArPS3/kwAAAADAQLxOAkAorAPD9jsJAAWAACzIryAChAYquC3/hwAQALjVsvoKAsA78P/b8j8JAAWFWibL7wUAAAAAAAAAgAAQSszztjxPAkAAIFKL+DkJAAFAAgfAoyAAnFLqt2z/lwAQSoj2EvwPAkAhoFIL8DsJAK+U3mYDACAAnJAIgggAgAAwAAAABAAAAkC7///7AADIK/fd/+8bICAgnFP/v68AgIBwzun3lgAAKsp59Xf7DgAIAOGFXk0bAAAAAABKACoAgADwSq31vgAAAkAph9dTAgCICIWUfu8LACgABFImECAAAAAAAAAAAAAAEkABBQ5DAAAAAAAAAAACAAA=";
var PAIRS = null;
var ALPHA_INDEX = null;
function b64decode(s) {
  const tbl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const clean = s.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor(clean.length * 6 / 8));
  let buf = 0;
  let bits = 0;
  let o = 0;
  for (let i = 0; i < clean.length; i++) {
    buf = (buf << 6 | tbl.indexOf(clean[i])) & 16777215;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = buf >> bits & 255;
    }
  }
  return out;
}
function pairsReady() {
  if (PAIRS === null) {
    if (!HI_PAIRS_B64) return false;
    PAIRS = b64decode(HI_PAIRS_B64);
    ALPHA_INDEX = /* @__PURE__ */ new Map();
    for (let i = 0; i < HI_ALPHABET.length; i++) ALPHA_INDEX.set(HI_ALPHABET[i], i);
  }
  return true;
}
function hindiWordPlausible(uni) {
  if (!pairsReady()) return true;
  const N = HI_ALPHABET.length;
  const idx = ALPHA_INDEX;
  const pairs = PAIRS;
  const has = (bit) => (pairs[bit >> 3] & 1 << (bit & 7)) !== 0;
  let prev = 0;
  let any = false;
  for (let i = 0; i < uni.length; i++) {
    let ch = uni[i];
    if (ch === "ऩ" || ch === "ऱ" || ch === "ऴ") {
      const base = ch === "ऩ" ? "न" : ch === "ऱ" ? "र" : "ळ";
      const k0 = idx.get(base);
      if (!has(prev * N + k0)) return false;
      prev = k0;
      any = true;
      ch = "़";
    }
    const k = idx.get(ch);
    if (k === void 0 || k < 2) {
      if (any && !has(prev * N + 1)) return false;
      prev = 0;
      any = false;
      continue;
    }
    if (!has(prev * N + k)) return false;
    prev = k;
    any = true;
  }
  if (any && !has(prev * N + 1)) return false;
  return true;
}
var HINDI_FIRST_LIST = "us Us in can flag muds buds cpus best Ok ok lc dc dg eu Mp";
var HINDI_FIRST = null;
function isHindiFirst(token) {
  if (HINDI_FIRST === null) HINDI_FIRST = new Set(HINDI_FIRST_LIST.split(" "));
  return HINDI_FIRST.has(token);
}
var KRUTI_COMMON_LIST = `dk ds dh esa gS gSa vkSj ls us dks ij Hkh ;g og Fkk Fkh Fks gks dj fd rFkk tks rks bl ml mu bu ge rqe vki vc tc rc dc lc dqN ugha gh fy, ;k ;s os ,d nks rhu rd tk x;k x;h x;s fd;k fd, dh tkrh gksxk gksxh jgk jgh jgs ckn igys lkFk }kjk vkt dy o"kZ fnu ckr dke lHkh vius viuh viuk mudh mlds muds bld blds blds lnL; ljdkj Hkkjr ns'k jkT; ftyk`;
var KRUTI_COMMON = null;
function isKrutiCommonWord(token) {
  if (KRUTI_COMMON === null) KRUTI_COMMON = new Set(KRUTI_COMMON_LIST.split(" "));
  return KRUTI_COMMON.has(token) || KRUTI_COMMON.has(token.replace(/(?:AA|[A\]\-,.;:!?])+$/, ""));
}
var LEAD_PUNCT = `([{<"'‘“¼Þ^`;
var TRAIL_PUNCT = `)]}>"'.,;:!?’”½ß*\\%&-`;
var KEEP_LEAD = `("'‘“`;
var KEEP_TRAIL = `.,;:!?)"'’”`;
var URL_RE = /^(?:https?:\/\/|ftp:\/\/|www\.)[^\s]+$/i;
var EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
var FILE_RE = /^[A-Za-z0-9][A-Za-z0-9_\-.]*\.(?:pdf|docx?|xlsx?|pptx?|txt|csv|rtf|odt|ods|odp|jpe?g|png|gif|bmp|webp|tiff?|svg|heic|zip|rar|7z|html?|css|js|ts|json|xml|md|mp[34]|wav|avi|mkv|mov|exe|apk|msi|epub|psd|ai|eps)$/i;
function isFileName(s) {
  if (!FILE_RE.test(s)) return false;
  const ext = s.slice(s.lastIndexOf(".") + 1);
  return ext === ext.toLowerCase() || ext === ext.toUpperCase();
}
var NUMBER_RE = /^[0-9]+(?:[.,:/-][0-9]+)*$/;
var PERCENT_RE = /^[0-9]+(?:[.,][0-9]+)?%$/;
var ORDINAL_RE = /^[0-9]+(?:st|nd|rd|th)$/i;
var ALNUM_CODE_RE = /^[A-Z]{1,6}-?[0-9]{1,6}$/;
var WORD_RE = /^[A-Za-z](?:[A-Za-z'\u2019-]*[A-Za-z])?$/;
var CONTRACTION_RE = /^[A-Za-z]+['\u2019](?:s|t|re|ve|ll|d|m)$/i;
var WHOLE_TRAIL = `.,;:!?)]}"'’”½ßA\\-&`;
function hasNonAscii(s) {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 126) return true;
  return false;
}
function classifyKrutiToken(core, whole, plausible) {
  if (whole.length <= 512 && /[.@:/]/.test(whole)) {
    if (URL_RE.test(whole) || EMAIL_RE.test(whole) || isFileName(whole)) return "E";
    if (URL_RE.test(core) || EMAIL_RE.test(core) || isFileName(core)) return "E";
  }
  if (core.length > 64 || hasNonAscii(core.replace(/\u2019/g, "'"))) return "K";
  const c0 = core.charCodeAt(0);
  if (c0 >= 48 && c0 <= 57) {
    if (NUMBER_RE.test(core)) return "N";
    if (ORDINAL_RE.test(core)) return "E";
  }
  if (ALNUM_CODE_RE.test(core)) return isKnownAcronym(core.replace(/[-0-9]/g, "")) || !plausible(core) ? "E" : "e";
  if (!WORD_RE.test(core)) return "K";
  if (/['\u2019]/.test(core) && !CONTRACTION_RE.test(core)) return "K";
  const letters = core.replace(/['\u2019-]/g, "");
  if (letters.length === 1) {
    if (letters === "a" || letters === "I") return "a";
    if (letters === "A") return "I";
    return "K";
  }
  if (/^A+$/.test(letters)) return "K";
  if (isHindiFirst(core)) return "f";
  const lower = letters.toLowerCase();
  const allCaps = letters === letters.toUpperCase();
  const capitalised = !allCaps && letters[0] === letters[0].toUpperCase() && letters.slice(1) === letters.slice(1).toLowerCase();
  const allLower = letters === lower;
  const inList = isEnglishWordForm(core.toLowerCase());
  if (allCaps) {
    if (inList || isKnownAcronym(letters)) return plausible(core) ? "e" : "E";
    if (!plausible(core)) return "E";
    return "K";
  }
  if (inList) return plausible(core) ? "e" : "E";
  if ((allLower || capitalised) && letters.length >= 3) return "U";
  return "K";
}
function isSpaceCode(c) {
  return c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12 || c === 160 || c >= 8192 && c <= 8202 || c === 8232 || c === 8233 || c === 8239 || c === 8287 || c === 12288;
}
function findEnglishKruti(s, kept, plausible) {
  const toks = [];
  const clsCache = /* @__PURE__ */ new Map();
  const n = s.length;
  let line = 0;
  let i = 0;
  while (i < n) {
    const c = s.charCodeAt(i);
    if (isSpaceCode(c)) {
      if (c === 10) line++;
      i++;
      continue;
    }
    if (c === 38) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && !isSpaceCode(s.charCodeAt(j)) && s.charCodeAt(j) !== 38) j++;
    let a = i;
    let b = j;
    while (a < b && LEAD_PUNCT.indexOf(s[a]) >= 0) a++;
    while (b > a && TRAIL_PUNCT.indexOf(s[b - 1]) >= 0) b--;
    if (b > a) {
      const core = s.slice(a, b);
      let we = j;
      while (we > i && WHOLE_TRAIL.indexOf(s[we - 1]) >= 0) we--;
      const whole = s.slice(i, we);
      let cls;
      if (PERCENT_RE.test(s.slice(a, j)) && b === j - 1) {
        cls = "Q";
        b = j;
      } else if (whole === core) {
        const hit = clsCache.get(core);
        if (hit === void 0) {
          cls = classifyKrutiToken(core, whole, plausible);
          clsCache.set(core, cls);
        } else cls = hit;
      } else cls = classifyKrutiToken(core, whole, plausible);
      if (cls === "E" && (URL_RE.test(whole) || EMAIL_RE.test(whole))) {
        a = i;
        b = i + whole.length;
      }
      if (core.length > 64 && cls !== "E") cls = "K";
      toks.push({ start: a, end: b, i, j, line, cls, english: cls === "E" || cls === "Q", lowerFirst: /^[a-z]/.test(core), bare: a === i && b === j });
    } else {
      toks.push({ start: i, end: i, i, j, line, cls: "P", english: false, lowerFirst: false, bare: false });
    }
    i = j;
  }
  if (toks.length === 0) return null;
  const candidate = (t, line0) => t !== void 0 && t.line === line0 && t.cls !== "K" && t.cls !== "U" && t.cls !== "P" && t.cls !== "Q";
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (t.cls !== "U") continue;
    let p = k - 1;
    while (p >= 0 && toks[p].cls === "P") p--;
    let q = k + 1;
    while (q < toks.length && toks[q].cls === "P") q++;
    const prev = p >= 0 ? toks[p] : void 0;
    if (candidate(prev, t.line) || prev !== void 0 && prev.cls === "u" && prev.line === t.line || candidate(toks[q], t.line)) {
      const w = s.slice(t.start, t.end);
      t.cls = plausible(w) ? "K" : "u";
    } else t.cls = "K";
  }
  let k0 = 0;
  while (k0 < toks.length) {
    const t0 = toks[k0];
    if (t0.cls === "K" || t0.cls === "P") {
      k0++;
      continue;
    }
    const run = [];
    let k = k0;
    const line0 = t0.line;
    while (k < toks.length && toks[k].line === line0 && toks[k].cls !== "K") {
      if (toks[k].cls !== "P") run.push(toks[k]);
      k++;
    }
    let leftK = false;
    for (let m = k0 - 1; m >= 0 && toks[m].line === line0; m--) {
      if (toks[m].cls === "P") continue;
      leftK = toks[m].cls === "K";
      break;
    }
    const rightK = k < toks.length && toks[k].line === line0 && toks[k].cls === "K";
    let sure = 0;
    for (const t of run) if (t.cls === "E") sure++;
    if (sure > 0) {
      const last = run.length - 1;
      for (let m = 0; m <= last; m++) {
        const t = run[m];
        const leftOk = m > 0 || !leftK && sure >= 2;
        const rightOk = m < last || !rightK && sure >= 2;
        switch (t.cls) {
          case "E":
          case "e":
            t.english = true;
            break;
          case "N":
            t.english = run.length > 1;
            break;
          case "f":
          case "u":
            t.english = leftOk && rightOk;
            break;
          case "a":
            t.english = true;
            break;
          case "I":
            t.english = leftOk && m < last && run[m + 1].lowerFirst;
            break;
          default:
            break;
        }
      }
    }
    k0 = k;
  }
  let mask = null;
  const seen = /* @__PURE__ */ new Set();
  for (const t of toks) {
    if (!t.english || t.end <= t.start) continue;
    if (mask === null) mask = new Uint8Array(n);
    let a = t.start;
    let b = t.end;
    if (t.cls !== "N" && t.cls !== "Q") {
      while (a > t.i && KEEP_LEAD.indexOf(s[a - 1]) >= 0) a--;
      while (b < t.j && KEEP_TRAIL.indexOf(s[b]) >= 0) b++;
    }
    mask.fill(1, a, b);
    const w = s.slice(t.start, t.end);
    if (t.cls !== "N" && t.cls !== "Q" && !seen.has(w)) {
      seen.add(w);
      if (kept.length < 1e3) kept.push(w);
    }
  }
  return mask;
}

// engine/hindi/kruti.ts
var C_HALANT = 2381;
var C_NUKTA = 2364;
var C_AA = 2366;
var C_I = 2367;
var C_E = 2375;
var C_AI = 2376;
var C_O = 2379;
var C_AU = 2380;
var C_CE = 2373;
var C_CO = 2377;
var C_ANUS = 2306;
var C_CHANDRA = 2305;
var C_VISARGA = 2307;
var C_RA = 2352;
var C_A_LETTER = 2309;
var C_AA_LETTER = 2310;
var C_E_LETTER = 2319;
var C_AI_LETTER = 2320;
var C_O_LETTER = 2323;
var C_AU_LETTER = 2324;
var C_CAND_O_LETTER = 2321;
var C_CAND_E_LETTER = 2317;
var C_MI = M_I.charCodeAt(0);
var C_MIA = M_I_AN.charCodeAt(0);
var C_MREPH = M_REPH.charCodeAt(0);
var C_MHALF = M_HALF.charCodeAt(0);
var C_MVIS = 57349;
function isCons(c) {
  return c >= 2325 && c <= 2361 || c >= 2392 && c <= 2399;
}
function isVowelSign(c) {
  return c >= 2366 && c <= 2380 || c >= 2382 && c <= 2383 || c >= 2389 && c <= 2391 || c === 2402 || c === 2403;
}
function isMark(c) {
  return c === C_ANUS || c === C_CHANDRA;
}
function isHalantLike(c) {
  return c === C_HALANT || c === C_MHALF;
}
function isDevanagari(c) {
  return c >= 2304 && c <= 2431;
}
function isSpaceCode2(c) {
  return c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12 || c === 160 || c >= 8192 && c <= 8202 || c === 8232 || c === 8233 || c === 8239 || c === 8287 || c === 12288;
}
function isAsciiDigit(c) {
  return c >= 48 && c <= 57;
}
function isLatinLetter(c) {
  return c >= 65 && c <= 90 || c >= 97 && c <= 122;
}
var TAB_SIZE = 8736;
var FIRST = null;
var LETTER_CODE = null;
function tables() {
  if (FIRST) return FIRST;
  const first = new Array(TAB_SIZE);
  const letter = new Uint8Array(TAB_SIZE);
  const map = buildKrutiToUnicode();
  map.forEach((v, k) => {
    const c = k.charCodeAt(0);
    const e = { key: k, len: k.length, val: Array.from(v, (ch) => ch.charCodeAt(0)) };
    (first[c] ??= []).push(e);
    const v0 = v.charCodeAt(0);
    if (k.length === 1 && (isDevanagari(v0) || v0 >= 57344) && v !== "।" && v !== "॥" && v !== "ऽ" && v !== "॰" && !(v0 >= 2406 && v0 <= 2415)) letter[c] = 1;
  });
  for (const list of first) if (list) list.sort((a, b) => b.len - a.len);
  letter[8211] = 1;
  letter[8212] = 1;
  letter["%".charCodeAt(0)] = 0;
  FIRST = first;
  LETTER_CODE = letter;
  return first;
}
function isLetterCode(c) {
  tables();
  return c < TAB_SIZE && LETTER_CODE[c] === 1;
}
function foldInputChar(c) {
  if (c >= 128 && c <= 159) {
    const m = CP1252_C1[c - 128];
    return m ? m : null;
  }
  if (c >= 61472 && c <= 61695) {
    const b = c - 61440;
    if (b >= 128 && b <= 159) {
      const m = CP1252_C1[b - 128];
      return m ? m : null;
    }
    return String.fromCharCode(b);
  }
  return null;
}
function foldInput(src) {
  let out = null;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    if (c < 128 || c > 159 && c < 61472 || c > 61695) continue;
    const f = foldInputChar(c);
    if (f !== null) {
      if (out === null) out = src.split("");
      out[i] = f;
    }
  }
  return out === null ? src : out.join("");
}
var COLON_SET = null;
function colonLabel(w) {
  if (COLON_SET === null) COLON_SET = new Set(COLON_LABELS);
  return COLON_SET.has(w);
}
var Buf = class {
  a;
  o;
  n = 0;
  constructor(size) {
    this.a = new Uint16Array(Math.max(16, size));
    this.o = new Uint8Array(Math.max(16, size));
  }
  grow(extra) {
    if (this.n + extra <= this.a.length) return;
    let size = this.a.length * 2;
    while (size < this.n + extra) size *= 2;
    const a = new Uint16Array(size);
    a.set(this.a.subarray(0, this.n));
    const o = new Uint8Array(size);
    o.set(this.o.subarray(0, this.n));
    this.a = a;
    this.o = o;
  }
  push(c, opaque = 0) {
    if (this.n >= this.a.length) this.grow(1);
    this.a[this.n] = c;
    this.o[this.n] = opaque;
    this.n++;
  }
  /** Last unit when it is not opaque, else -1. */
  last(back = 1) {
    const p = this.n - back;
    return p >= 0 && !this.o[p] ? this.a[p] : -1;
  }
  insert(at, units) {
    const k = units.length;
    this.grow(k);
    this.a.copyWithin(at + k, at, this.n);
    this.o.copyWithin(at + k, at, this.n);
    for (let m = 0; m < k; m++) {
      this.a[at + m] = units[m];
      this.o[at + m] = 0;
    }
    this.n += k;
  }
  toString() {
    const a = this.a;
    for (let i = 0; i < this.n; i++) if (a[i] === C_MHALF && !this.o[i]) a[i] = C_HALANT;
    const parts = [];
    for (let k = 0; k < this.n; k += 8192) {
      parts.push(String.fromCharCode.apply(null, a.subarray(k, Math.min(this.n, k + 8192))));
    }
    return parts.join("");
  }
};
function isOutPunct(c) {
  return c < 128 ? !isLatinLetter(c) && !isAsciiDigit(c) : c === 2404 || c === 2405 || c >= 8208 && c <= 8286;
}
function tokenize(s, ctx) {
  const first = tables();
  const keep = ctx.keep;
  const n = s.length;
  const b = new Buf(n + (n >> 1) + 16);
  let i = 0;
  while (i < n) {
    const c = s.charCodeAt(i);
    if (keep !== null && keep[i]) {
      b.push(c, 1);
      i++;
      continue;
    }
    if (isSpaceCode2(c)) {
      b.push(c);
      i++;
      continue;
    }
    if (c === 37) {
      i++;
      const prev = b.n > 0 && !b.o[b.n - 1] ? b.a[b.n - 1] : -1;
      const nx = i < n && !(keep !== null && keep[i]) ? s.charCodeAt(i) : -1;
      if (prev < 0 || isSpaceCode2(prev) || isAsciiDigit(prev) || isOutPunct(prev)) b.push(58);
      else if (nx === 38) b.push(58);
      else if (nx >= 0 && isLetterCode(nx)) b.push(C_VISARGA);
      else if (ctx.visarga === "colon") b.push(58);
      else if (ctx.visarga === "visarga") b.push(C_VISARGA);
      else b.push(C_MVIS);
      continue;
    }
    if (c === 8211 || c === 8212) {
      const nx = i + 1 < n && !(keep !== null && keep[i + 1]) ? s.charCodeAt(i + 1) : -1;
      if (nx >= 0 && isLetterCode(nx)) {
        b.push(c === 8211 ? 2342 : 2325);
        b.push(2371);
      } else b.push(c);
      i++;
      continue;
    }
    let hit = null;
    const list = c < TAB_SIZE ? first[c] : void 0;
    if (list !== void 0) {
      for (const e of list) {
        if (e.len === 1) {
          hit = e;
          break;
        }
        if (i + e.len <= n && s.startsWith(e.key, i)) {
          let ok = true;
          if (keep !== null) {
            for (let m = 1; m < e.len; m++) if (keep[i + m]) ok = false;
          }
          if (ok) {
            hit = e;
            break;
          }
        }
      }
    }
    if (hit === null) {
      if (isAsciiDigit(c) || c === 33) {
        b.push(c);
      } else {
        const isHigh = c >= 55296 && c <= 56319 && i + 1 < n;
        const ch = isHigh ? s.slice(i, i + 2) : s[i];
        const known = isDevanagari(c) || c === 8204 || c === 8205 || c >= 57344 && c <= 57599;
        if (!known && ctx.unknown !== null) ctx.unknown.add(ch);
        if (ctx.anomalies >= 0 && !isDevanagari(c)) ctx.anomalies++;
        b.push(c, 1);
        if (isHigh) {
          b.push(s.charCodeAt(i + 1), 1);
          i++;
        }
      }
      i++;
      continue;
    }
    const v = hit.val;
    const v0 = v[0];
    const last = b.last();
    if (hit.len === 1 && v.length === 1) {
      if (v0 === C_ANUS && last === C_ANUS) {
        i++;
        continue;
      }
      if (v0 === C_E && last === C_ANUS && b.last(2) === C_E) {
        i++;
        continue;
      }
      if (v0 === C_MREPH && last === C_MREPH) {
        i++;
        continue;
      }
    }
    if ((v0 === C_AA || v0 === C_O || v0 === C_AU) && last === 32 && b.last(2) === C_MHALF) b.n--;
    if (v0 === C_NUKTA && v.length === 1 && isHalantLike(last) && b.n >= 2 && isCons(b.last(2))) {
      b.a[b.n - 1] = C_NUKTA;
      b.push(last);
      i++;
      continue;
    }
    b.grow(v.length);
    for (let m = 0; m < v.length; m++) {
      b.a[b.n] = v[m];
      b.o[b.n] = 0;
      b.n++;
    }
    i += hit.len;
  }
  return b;
}
function clusterEnd(a, o, n, j) {
  let k = j + 1;
  if (k < n && !o[k] && a[k] === C_NUKTA) k++;
  while (k + 1 < n && !o[k] && !o[k + 1] && isHalantLike(a[k]) && isCons(a[k + 1])) {
    k += 2;
    if (k < n && !o[k] && a[k] === C_NUKTA) k++;
  }
  return k;
}
var COMPOSE_NUKTA = { 2344: 2345, 2352: 2353, 2355: 2356 };
function reorder(at, ctx) {
  const a = at.a;
  const o = at.o;
  const n = at.n;
  const out = new Buf(n + 16);
  const count = ctx.anomalies >= 0;
  const put = (c) => {
    if (isVowelSign(c)) {
      let p = out.n;
      while (p > 0 && !out.o[p - 1] && isMark(out.a[p - 1])) p--;
      const hasBase = p > 0 && !out.o[p - 1];
      if (p < out.n && !hasBase) p = out.n;
      let prev = p > 0 && !out.o[p - 1] ? out.a[p - 1] : -1;
      if (isHalantLike(prev)) {
        const half = prev === C_MHALF;
        if (half && (c === C_AA || c === C_O || c === C_AU)) {
          out.a.copyWithin(p - 1, p, out.n);
          out.o.copyWithin(p - 1, p, out.n);
          out.n--;
          if (c === C_AA) return;
          c = c === C_O ? C_E : C_AI;
        } else {
          out.a.copyWithin(p - 1, p, out.n);
          out.o.copyWithin(p - 1, p, out.n);
          out.n--;
          if (count && half) ctx.anomalies++;
        }
        p--;
        prev = p > 0 && !out.o[p - 1] ? out.a[p - 1] : -1;
      }
      let merged = -1;
      if (prev === C_AA) merged = c === C_E ? C_O : c === C_AI ? C_AU : c === C_CE ? C_CO : -1;
      else if (prev === C_AA_LETTER && c === C_CE) merged = C_CAND_O_LETTER;
      else if (prev === C_A_LETTER) merged = c === C_AA ? C_AA_LETTER : c === C_O ? C_O_LETTER : c === C_AU ? C_AU_LETTER : c === C_CO ? C_CAND_O_LETTER : -1;
      else if (prev === C_E_LETTER) merged = c === C_E ? C_AI_LETTER : c === C_CE ? C_CAND_E_LETTER : -1;
      if (merged >= 0) {
        out.a[p - 1] = merged;
        return;
      }
      if (count && !(isCons(prev) || prev === C_NUKTA)) ctx.anomalies++;
      if (p === out.n) out.push(c);
      else out.insert(p, [c]);
      return;
    }
    const last = out.last();
    if (c === C_HALANT || c === C_MHALF) {
      if (isHalantLike(last)) {
        if (c === C_HALANT) out.a[out.n - 1] = C_HALANT;
        return;
      }
      if (count && !isCons(last) && last !== C_NUKTA) ctx.anomalies++;
      out.push(c);
      return;
    }
    if (c === C_NUKTA) {
      if (isHalantLike(last) && isCons(out.last(2))) {
        out.a[out.n - 1] = C_NUKTA;
        out.push(last);
        return;
      }
      if (isVowelSign(last) || isMark(last)) {
        let p = out.n;
        while (p > 0 && !out.o[p - 1] && (isVowelSign(out.a[p - 1]) || isMark(out.a[p - 1]))) p--;
        if (p > 0 && !out.o[p - 1] && isCons(out.a[p - 1])) {
          const comp2 = COMPOSE_NUKTA[out.a[p - 1]];
          if (comp2 !== void 0) out.a[p - 1] = comp2;
          else out.insert(p, [C_NUKTA]);
          return;
        }
      }
      const comp = COMPOSE_NUKTA[last];
      if (comp !== void 0) {
        out.a[out.n - 1] = comp;
        return;
      }
      if (count && !isCons(last)) ctx.anomalies++;
      out.push(c);
      return;
    }
    if (isMark(c) && c === last) return;
    if (count) {
      if ((isMark(c) || c === C_VISARGA) && (last < 0 || isSpaceCode2(last) || isOutPunct(last))) ctx.anomalies++;
      if (isCons(c) || isMark(c)) {
      } else if (last === C_MHALF) ctx.anomalies++;
    }
    out.push(c);
  };
  const reph = () => {
    const A = out.a;
    const O = out.o;
    let p = out.n;
    while (p > 0 && !O[p - 1] && (isVowelSign(A[p - 1]) || isMark(A[p - 1]))) p--;
    let q = p;
    if (q > 0 && !O[q - 1] && A[q - 1] === C_NUKTA) q--;
    if (q > 0 && !O[q - 1] && isCons(A[q - 1])) {
      q--;
      for (; ; ) {
        if (q < 2 || O[q - 1] || !isHalantLike(A[q - 1])) break;
        let r = q - 2;
        if (!O[r] && A[r] === C_NUKTA && r >= 1) r--;
        if (O[r] || !isCons(A[r])) break;
        q = r;
      }
      out.insert(q, [C_RA, C_HALANT]);
      return;
    }
    if (count) ctx.anomalies++;
    out.push(C_RA);
    out.push(C_HALANT);
  };
  const visarga = () => {
    const last = out.last();
    if (isVowelSign(last) || isMark(last)) {
      out.push(58);
      return;
    }
    if (isCons(last) || last === C_NUKTA) {
      let p = out.n;
      while (p > 0 && out.n - p < 40 && !out.o[p - 1] && isDevanagari(out.a[p - 1])) p--;
      const w = String.fromCharCode.apply(null, Array.from(out.a.subarray(p, out.n)));
      out.push(colonLabel(w) ? 58 : C_VISARGA);
      return;
    }
    out.push(58);
  };
  for (let i = 0; i < n; ) {
    const c = a[i];
    if (o[i]) {
      out.push(c, 1);
      i++;
      continue;
    }
    if (c === C_MI || c === C_MIA) {
      let j = i + 1;
      while (j < n && !o[j] && isMark(a[j])) j++;
      if (j < n && !o[j] && isCons(a[j])) {
        const k = clusterEnd(a, o, n, j);
        for (let m = j; m < k; m++) put(a[m]);
        put(C_I);
        if (c === C_MIA) out.push(C_ANUS);
        for (let m = i + 1; m < j; m++) out.push(a[m]);
        i = k;
        continue;
      }
      if (count) ctx.anomalies++;
      out.push(C_I);
      if (c === C_MIA) out.push(C_ANUS);
      i++;
      continue;
    }
    if (c === C_MREPH) {
      reph();
      i++;
      continue;
    }
    if (c === C_MVIS) {
      visarga();
      i++;
      continue;
    }
    put(c);
    i++;
  }
  if (count && out.n > 0 && out.a[out.n - 1] === C_MHALF && !out.o[out.n - 1]) ctx.anomalies++;
  if (count) {
    for (let i = 0; i + 1 < out.n; i++) {
      if (out.a[i] === C_MHALF && !out.o[i] && !isCons(out.a[i + 1])) ctx.anomalies++;
    }
  }
  return out.toString();
}
function decodeKruti(src, keep, unknown, opts, folded) {
  const s = folded ?? foldInput(src);
  const ctx = { keep, unknown, visarga: opts.visarga ?? "auto", anomalies: -1 };
  return reorder(tokenize(s, ctx), ctx);
}
var PLAUSIBLE_CACHE = /* @__PURE__ */ new Map();
function krutiPlausible(token) {
  const hit = PLAUSIBLE_CACHE.get(token);
  if (hit !== void 0) return hit;
  const ctx = { keep: null, unknown: null, visarga: "auto", anomalies: 0 };
  const uni = reorder(tokenize(foldInput(token), ctx), ctx);
  const ok = ctx.anomalies === 0 && hindiWordPlausible(uni);
  if (PLAUSIBLE_CACHE.size > 2e4) PLAUSIBLE_CACHE.clear();
  PLAUSIBLE_CACHE.set(token, ok);
  return ok;
}
function krutiToUnicode(text, opts) {
  if (!text) return "";
  const o = opts ?? {};
  const folded = foldInput(text);
  const keep = o.keepEnglish === false ? null : findEnglishKruti(folded, [], krutiPlausible);
  return decodeKruti(text, keep, null, o, folded);
}
var KRUTI_MARKERS = new Set(Array.from("¡¥ª«±³¶·¸º¼½¾¿ÀÁÃÄÅÆÇÈÉÊËÌÍÎÏÑÒÓÔÖØÙÜÝÞßàáâãäåæçèéêëìíîïñô÷ŒŠŸƒ„…†‡ˆ‰‹‚™"));
var KRUTI_INNER = /[A-Za-z][;'"[\]{}|=`~+\\/<>#:)%&]|[;'"[{}|=`~+\\/<>#:)][A-Za-z]|[a-z]A$|^[;'"[{|=`~+\\/<>#:)]/;
var CONTRACTION = /^[A-Za-z]+'(?:s|t|re|ve|ll|d|m)$/i;
function detectEncoding(text) {
  const s0 = text ?? "";
  const s = s0.length > 2e5 ? s0.slice(0, 2e5) : s0;
  let uni = 0;
  let kru = 0;
  let eng = 0;
  let other = 0;
  const n = s.length;
  let i = 0;
  while (i < n) {
    while (i < n && isSpaceCode2(s.charCodeAt(i))) i++;
    if (i >= n) break;
    let j = i;
    while (j < n && !isSpaceCode2(s.charCodeAt(j))) j++;
    const tok = foldInput(s.slice(i, j));
    i = j;
    let dev = 0;
    let marker = 0;
    let letters = 0;
    for (let k = 0; k < tok.length; k++) {
      const c = tok.charCodeAt(k);
      if (isDevanagari(c)) dev++;
      else if (KRUTI_MARKERS.has(tok[k])) marker++;
      if (isLatinLetter(c)) letters++;
    }
    if (dev > 0) {
      uni++;
      continue;
    }
    if (letters === 0 && marker === 0) {
      other++;
      continue;
    }
    if (marker > 0 || KRUTI_INNER.test(tok) && !CONTRACTION.test(tok.replace(/[.,;:!?)"']+$/, ""))) {
      kru++;
      continue;
    }
    if (isKrutiCommonWord(tok)) {
      kru++;
      continue;
    }
    let a = 0;
    let b = tok.length;
    while (a < b && LEAD_PUNCT.indexOf(tok[a]) >= 0) a++;
    while (b > a && TRAIL_PUNCT.indexOf(tok[b - 1]) >= 0) b--;
    const core = tok.slice(a, b);
    if (!core) {
      other++;
      continue;
    }
    const cls = classifyKrutiToken(core, tok, krutiPlausible);
    if (cls === "E") eng++;
    else if (cls === "e" || cls === "a" || cls === "I") eng += 0.6, kru += 0.4;
    else if (cls === "f") kru += 0.7, eng += 0.3;
    else if ((cls === "K" || cls === "U") && krutiPlausible(core)) kru++;
    else if (cls === "U") eng++;
    else if (cls === "N") other++;
    else eng += 0.5;
  }
  const total = uni + kru + eng;
  if (total === 0) {
    if (other === 0) return { kind: "empty", confidence: 1, detail: { unicodeWords: 0, krutiWords: 0, englishWords: 0 } };
    return { kind: "english", confidence: 0.3, detail: { unicodeWords: 0, krutiWords: 0, englishWords: 0 } };
  }
  const detail = { unicodeWords: uni, krutiWords: Math.round(kru), englishWords: Math.round(eng) };
  const size = Math.min(1, 0.5 + total / 20);
  const pu = uni / total;
  const pk = kru / total;
  const pe = eng / total;
  const round = (x) => Math.round(x * 100) / 100;
  if (pu >= 0.8) return { kind: "unicode", confidence: round(pu * size), detail };
  if (pk >= 0.7) return { kind: "kruti", confidence: round(pk * size), detail };
  if (pe >= 0.8) return { kind: "english", confidence: round(pe * size), detail };
  if (uni === 0 && pk >= 0.5) return { kind: "kruti", confidence: round(pk * size * 0.8), detail };
  return { kind: "mixed", confidence: round(Math.max(pu, pk, pe) * size), detail };
}
function isKrutiFont(name) {
  if (!name) return false;
  let n = name.trim().replace(/^[A-Z]{6}\+/, "");
  n = n.split(/[,]/)[0];
  n = n.replace(/[-_\s]+(bold|italic|oblique|regular|normal|light|medium|semibold|black|condensed|narrow|bolditalic|boldoblique)+$/i, "");
  n = n.replace(/(bold|italic|oblique|regular)+$/i, "");
  n = n.replace(/[-_\s]+/g, "").toLowerCase();
  if (!n) return false;
  for (const f of KRUTI_FONT_NAMES) if (f.replace(/[-_\s,]+/g, "").replace(/bold$/i, "").toLowerCase() === n) return true;
  return n === "krutidev010" || n === "krdev010";
}
export {
  detectEncoding,
  isKrutiFont,
  krutiToUnicode
};
