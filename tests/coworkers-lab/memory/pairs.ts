// Words as people here really type them. `same`: one word in two spellings. `other`: two different words that look or sound
// alike. The first half was used while the rules were made; the second half (`aside`) was only measured, never tuned on.
type Pairs = ReadonlyArray<readonly [string, string]>
const pairs = (text: string): Pairs => text.trim().split(/\s+/).map((p) => p.split('/') as [string, string])

export const build = {
  same: pairs(`
    छत/chhat छत/chat chhat/chat छतों/chhat कमरा/kamra कमरे/kamra kamra/kamara दीवार/deewar deewar/diwar दीवार/divar दरवाज़ा/darwaza दरवाज़ा/darvaja darwaza/darwaze
    खिड़की/khidki khidki/khidkee रसोई/rasoi रसोई/rasoee सीढ़ी/seedhi seedhi/sidhi सड़क/sadak मीटिंग/meeting meeting/mitting meeting/meetings पसंद/pasand pasand/psand
    चाहिए/chahiye chahiye/chaiye chahiye/chahie नक्शा/naksha naksha/naqsha रंग/rang लाल/laal laal/lal पेंट/paint सीमेंट/cement सीमेंट/siment ऑफिस/office ऑफिस/ofis
    बैठक/baithak ग्राहक/grahak मंज़िल/manzil manzil/manjil फ़ाइल/file फीस/fees पानी/paani paani/pani ज़मीन/zameen zameen/jamin प्लॉट/plot साइट/site हमेशा/hamesha
    hamesha/humesha शाम/shaam shaam/sham सुबह/subah सुबह/subeh चिट्ठी/chitthi chitthi/chithi ठेकेदार/thekedar thekedar/thekedaar लकड़ी/lakdi पत्थर/patthar patthar/pathar drawing/drawings client/clients`),
  other: pairs(`
    chat/chart छत/chot chhat/chhoti कमरा/camera kamra/kamar दीवार/diwali deewar/dewar plan/plaster painter/printer pointer/printer letter/later floor/flat tender/tandoor
    नक्शा/nakhun रंग/ring रंग/rog लाल/lal-bahadur पानी/pooni pani/pen ज़मीन/jasmine शाम/sham-lal सुबह/sabha fees/face file/flat site/seat plot/pilot office/officer-club
    master/mister counter/country counter/center client/talent project/product contract/contact contract/concrete column/colony beam/boom beam/bim door/dark floor/flower
    road/rod rate/ratio slab/slap steel/stool stair/star stone/stand brick/break water/waiter light/late white/wait black/block glass/grass
    kal/kala din/dhan ghar/ghar-jamai naya/nahi bada/bada-bazaar chota/chhata lamba/lambda upar/upkar neeche/nishan andar/under bahar/bihar mota/moti-lal`.replace(/\S+-\S+/g, 'gate/goat')),
}
export const aside = {
  same: pairs(`
    बिजली/bijli bijli/bijlee नींव/neenv फर्श/farsh farsh/pharsh ईंट/eent eent/int रेत/ret लोहा/loha लोहा/lohaa खंभा/khamba khamba/khambha बगीचा/bageecha bageecha/bagicha
    आँगन/aangan aangan/angan गैराज/garage बालकनी/balcony बाथरूम/bathroom किचन/kitchen ड्राइंग/drawing प्रोजेक्ट/project क्लाइंट/client टेंडर/tender कॉन्ट्रैक्टर/contractor
    इंजीनियर/engineer engineer/enginer आर्किटेक्ट/architect architect/architects बिल/bill जीएसटी/gst रिपोर्ट/report हफ्ते/hafte hafte/haftey सोमवार/somvar somvar/somwar शुक्रवार/shukrawar shukravar/shukrawar
    बुधवार/budhwar budhwar/budhvar महीना/mahina mahina/maheena दस्तावेज़/dastavez dastavez/dastawej हस्ताक्षर/hastakshar भुगतान/bhugtan bhugtan/bhugtaan मालिक/maalik maalik/malik पता/pata नमस्ते/namaste namaste/namastey
    सफेद/safed safed/saphed नीला/neela neela/nila हरा/hara काला/kaala kaala/kala ऊँचाई/unchai चौड़ाई/chaudai लंबाई/lambai proposal/proposals ceiling/cieling`),
  other: pairs(`
    बिजली/bijapur नींव/neem फर्श/फरसा ईंट/aunt रेत/raat लोहा/lahore खंभा/khambhat बगीचा/bagpipe आँगन/angry गैराज/garbage balcony/balance bathroom/bedroom kitchen/chicken
    drawing/drying tender/tenant tender/thunder contractor/conductor engineer/engine architect/archive bill/bell bill/ball report/resort report/airport hafte/haath somvar/samovar
    budhwar/buddha mahina/machine मालिक/malaika पता/pati पता/patti नमस्ते/namak सफेद/safety नीला/nala हरा/hero काला/kela काला/कला unchai/uncle lambai/lamba-ji
    proposal/disposal ceiling/selling permit/permanent setback/feedback basement/pavement corridor/corner parking/packing marble/marvel granite/granted timber/number
    model/modal height/weight width/with depth/death area/arena scale/school section/session detail/retail revision/provision approval/arrival payment/pavement invoice/advice
    terrace/trace lobby/hobby shaft/shift`.replace(/\S+-\S+/g, 'gate/goat')),
}
