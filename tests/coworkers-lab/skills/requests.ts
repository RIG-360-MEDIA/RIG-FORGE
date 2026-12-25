/**
 * What people here write when they want something, and which ready skill fits. Used to measure the choosing of skills.
 * `seen` was used to set the word lists. `held`, `late` and `last` were each written before they were counted the first
 * time; that first count is the honest one: held 55 of 60, late 32 of 40, last see choose.test.ts. All made up.
 */
export interface Request { say: string; want: readonly string[]; half: 'seen' | 'held' | 'late' | 'last' }

const fits: Record<string, { seen: string[]; held: string[] }> = {
  k01: {
    seen: ['Please fill in the building permit form on the municipal website for the Lakeview plot.', 'नगर निगम की वेबसाइट पर नक्शा पास कराने का फॉर्म भर दो', 'online permission ka form bharna hai, saari details files me hai'],
    held: ['The fire NOC application on the portal needs to be completed from these papers', 'पोर्टल पर परमिट का आवेदन भरना है, काग़ज़ साथ में हैं', 'sanction ke liye portal pe application bhar do please'],
  },
  k02: {
    seen: ['What papers are still missing before we submit this plan for sanction?', 'जमा करने से पहले कौन से कागज बाकी हैं, देख कर बताओ', 'submission ke pehle check karo kya kya documents missing hai'],
    held: ['Go through the file and tell me if anything is incomplete for the municipal submission', 'फाइल में क्या-क्या कम है, चेकलिस्ट बना दो', 'checklist banao, kaunse papers nahi mile abhi tak'],
  },
  k03: {
    seen: ['Issue the revised floor plans to the contractor and update the drawing register', 'ड्रॉइंग रजिस्टर अपडेट करके ठेकेदार को नई ड्रॉइंग भेजो', 'naye drawings issue karne hai, register bhi update karo'],
    held: ['Prepare a transmittal for these ten sheets, rev C', 'नई रिवीजन की ड्रॉइंग साइट को जारी करनी हैं', 'drawing ka transmittal bana ke bhejna hai contractor ko'],
  },
  k04: {
    seen: ['Does a G+3 building on a 200 sq m plot with 9 m road follow the rules?', 'इस प्लॉट पर कितना सेटबैक छोड़ना पड़ेगा?', '300 gaj ke plot pe kitne floor bana sakte hai niyam ke hisab se'],
    held: ['What FAR and ground coverage are allowed for a 12 metre road in a residential zone?', 'नियम के हिसाब से कितनी ऊंचाई तक बना सकते हैं', 'setback aur parking ke rules check karo is design ke liye'],
  },
  k05: {
    seen: ['Make a fee proposal for a new villa like the one we did for the last bungalow', 'पिछले प्रपोजल जैसा नया फीस प्रपोजल बनाओ', 'purane proposal ke jaisa naya proposal bana do school project ke liye'],
    held: ['We need a quotation of our architect fees for a hospital, base it on an earlier offer', 'नए क्लाइंट के लिए हमारी फीस का प्रस्ताव तैयार करो', 'client ko fees ka proposal dena hai, pichle wale se copy karke banao'],
  },
  k06: {
    seen: ['Turn these minutes into tasks with names and dates', 'मीटिंग के नोट्स से सबके काम बना दो', 'meeting me jo decide hua uske tasks bana do'],
    held: ["Here are my notes from today's coordination meeting, who has to do what?", 'बैठक में जो तय हुआ उसकी कार्य सूची बनाओ', 'MOM se action points nikaal ke sabko assign karo'],
  },
  k07: {
    seen: ['Give me a weekly report of all projects', 'इस हफ्ते की प्रोजेक्ट रिपोर्ट दो', 'is week ka project status bata do, kya late hai'],
    held: ['Where do all our projects stand right now?', 'सभी प्रोजेक्ट की साप्ताहिक स्थिति बताओ', 'har project ki weekly report chahiye monday ko'],
  },
  k08: {
    seen: ['Remind everyone who has overdue tasks', 'जिनका काम लेट है उनको याद दिला दो', 'jinke task pending hai unko reminder bhej do'],
    held: ['Chase the team about work that should have been finished last week', 'जिन लोगों के काम की तारीख निकल गई है उन्हें संदेश भेजो', 'late kaam walo ko message karo kab tak hoga'],
  },
  k09: {
    seen: ["Collect the structural consultant's drawings from my mail and file them", 'ईमेल में आई सलाहकार की ड्रॉइंग फोल्डर में रख दो', 'consultant ke drawings mail se nikaal ke folder me daalo'],
    held: ['The MEP and structure people have mailed their latest sheets, sort them into the project folders', 'स्ट्रक्चर कंसल्टेंट ने जो ड्रॉइंग मेल की हैं उन्हें सही जगह सेव करो', 'structural wale ne mail pe drawings bheji hai, sab download karke file karo'],
  },
  k10: {
    seen: ['Find suppliers for fire rated doors in Nagpur', 'अच्छे टाइल सप्लायर ढूंढो और तुलना करो', 'AAC block ke supplier dhundo pune me'],
    held: ['Who sells acoustic ceiling panels near Indore? I want a few options', 'यूपीवीसी खिड़की के विक्रेता खोजो', 'glass railing ka vendor chahiye, do teen options batao'],
  },
  k11: {
    seen: ['Ask these five vendors for their best price on vitrified tiles', 'सप्लायर से रेट मंगवाओ', 'in vendors ko mail karke rate mangao'],
    held: ['Send an enquiry for quotations for 40 windows', 'तीनों विक्रेताओं को कीमत पूछने का ईमेल लिखो', 'steel ka quotation mangwana hai sab supplier se'],
  },
  k12: {
    seen: ['Compare these three quotes', 'तीनों कोटेशन की तुलना करो', 'teeno quotation compare karo kaunsa sasta hai'],
    held: ['Which of the two contractor bids is really cheaper once tax is in?', 'किस ठेकेदार का रेट सबसे कम है, टेंडर देखकर बताओ', 'do supplier ke rate aaye hai, side by side table bana do'],
  },
  k13: {
    seen: ['Make a site visit report from my notes and photos', 'साइट विजिट की रिपोर्ट बना दो', 'aaj site gaya tha, uski report bana do photos ke saath'],
    held: ['I was at the site this morning, here are the pictures, write it up', 'साइट निरीक्षण की फोटो और नोट्स से रिपोर्ट तैयार करो', 'site inspection ke notes hai, report me daal do'],
  },
  k14: {
    seen: ['Write a letter to the client about the progress of their house', 'क्लाइंट को काम की प्रगति का पत्र लिखो', 'client ko update bhejna hai ki kaam kahan tak pahucha'],
    held: ['The owner wants to know how the work is going, draft an update for them', 'ग्राहक को चिट्ठी लिखो कि काम कितना हुआ', 'client ko batana hai project ki progress, ek letter bana do'],
  },
  k15: {
    seen: ['Remind the client about the pending payment for stage 2', 'क्लाइंट को बकाया पेमेंट की याद दिलाओ', 'client ka payment pending hai, reminder likho'],
    held: ['The invoice is 30 days overdue, write to them politely', 'फीस अभी तक नहीं आई, भुगतान के लिए लिखो', 'paisa nahi aaya abhi tak, client ko yaad dilao'],
  },
  k16: {
    seen: ['My downloads folder is a mess, tidy it up', 'मेरा फोल्डर साफ कर दो', 'folder saaf karo sab files bikhri hui hai'],
    held: ['Sort the files in the old projects directory into proper subfolders', 'फाइलें बिखरी पड़ी हैं, ठीक से जमा दो', 'desktop pe bahut files hai, arrange kar do'],
  },
  k17: {
    seen: ['Make a presentation about the school project for the trustees', 'प्रोजेक्ट का प्रेजेंटेशन बनाओ', 'client meeting ke liye ppt bana do'],
    held: ['I need ten slides on the housing scheme for tomorrow', 'कल की बैठक के लिए स्लाइड तैयार करो', 'is project ki slides banao design dikhane ke liye'],
  },
  k18: {
    seen: ['Tell me when the development authority changes a building rule', 'प्राधिकरण की वेबसाइट पर नई सूचना आए तो बताना', 'authority ki site pe naya notice aaye to batana'],
    held: ['Keep an eye on the municipal corporation page for new circulars', 'सरकारी अधिसूचना पर नज़र रखो', 'roz check karo koi naya government circular aaya kya'],
  },
  k19: {
    seen: ['Put this text into our letterhead as a proper document', 'इस लेख को लेटरहेड पर ठीक से बना दो', 'isko office format me word document bana do'],
    held: ['Format this note in our house style', 'इसको ऑफिस के फॉर्मेट में दस्तावेज़ बनाओ', 'letterhead pe type karke do ye matter'],
  },
  k20: {
    seen: ['Write an Instagram post about the finished clinic', 'पूरे हुए प्रोजेक्ट की सोशल मीडिया पोस्ट बनाओ', 'insta pe post daalni hai naye complete hue project ki'],
    held: ['We want to show our completed library on LinkedIn', 'इंस्टाग्राम के लिए हमारे बने हुए घर की पोस्ट लिखो', 'linkedin pe project ka post likh do jo khatam ho gaya'],
  },
  k21: {
    seen: ['Check this drawing list against our office standard', 'यह फाइल हमारे ऑफिस के मानक के हिसाब से है या नहीं, जाँचो', 'is document ko hamare office standard se check karo'],
    held: ['Does this specification keep to our CAD standard? Tell me rule by rule', 'हमारे अपने नियमों के अनुसार यह रिपोर्ट सही है क्या, पेज के साथ बताओ', 'dekho ye file hamare standard ke hisab se bani hai ya nahi'],
  },
  k22: {
    seen: ["Fill in the client's Word tender form with our details", 'इस टेंडर फॉर्म में हमारी जानकारी भर दो', 'client ne word ka form bheja hai, bhar do'],
    held: ['Please complete the bid form they attached', 'संलग्न निविदा प्रपत्र भरना है', 'ye tender form bharke do hamari company ke naam se'],
  },
  k23: {
    seen: ['Update our priced BOQ and keep the format', 'हमारे बीओक्यू में नए रेट डालो, फॉर्मेट वही रहे', 'boq me do item add karo, format same rakhna'],
    held: ['Change the steel rate in this Excel sheet, everything else must stay as it is', 'एक्सेल शीट में रेट अपडेट कर दो', 'isi file me rate badal do baaki sab same rahe'],
  },
  k24: {
    seen: ['The client sent the contract back with tracked changes, go through them', 'वर्ड फाइल में की गई टिप्पणियों का जवाब दो', 'contract ke tracked changes accept karo, sirf dusra wala nahi'],
    held: ['Go through the comments in this Word file and reply to them', 'अनुबंध में किए गए बदलाव स्वीकार करो', 'word file me jo comments aaye hai unka jawab do'],
  },
}

/** No ready skill fits. Many of them share a word with one: a letter, a drawing, a meeting. */
const none: { seen: string[]; held: string[] } = {
  seen: ['What is the weather in Jaipur tomorrow?', 'Translate this letter into Hindi', 'Put a meeting with the structural engineer on Friday at 4', 'What is 18% of 4,75,000?', 'कल सुबह 10 बजे मीटिंग रख दो', 'इस पेज का सार बताओ', 'mere account ka password kaise badle', 'ye photo me kya likha hai', 'Delete the old drawing from the project', 'Who is working on the Riverside project?', 'thank you, that is all', 'kal chutti hai kya', 'Open the tender file and read me the last page', 'How many tasks do I have today?', 'Find the phone number of the electrician in my contacts'],
  held: ['Book a train ticket to Bhopal for Monday', 'What did the client say in the last email?', 'Rename this file to plan-final', 'Convert 1200 square feet to square metres', 'आज कौन-कौन छुट्टी पर है?', 'इस ईमेल का जवाब लिख दो', 'mujhe excel me do column jodne hai', 'kal ki meeting cancel kar do', 'Summarise this contract in ten lines', 'Make the second paragraph shorter', 'Add a new task for me: call the surveyor tomorrow', 'What is the status of my leave request?', 'is file ka pdf bana do', 'Which project has the largest area?', 'हैलो, आप क्या-क्या कर सकते हो?'],
}

/** Written before the word lists were changed after the second count, and counted once at the end. Longer, mixed, with slips, as people type. */
const late: ReadonlyArray<readonly [string, string]> = [
  ['k01', 'I have scanned all the papers for the plot at Shanti Nagar. Can you go to the municipality portal and fill the building permission application for me? Ask me if some value is not clear.'],
  ['k01', 'bhai naksha manjuri ka online form bharwana hai aaj hi, plot ki sab detail pdf me hai'],
  ['k02', 'We submit on Thursday. Before that please check the file and make a list of whatever is missing or old.'],
  ['k02', 'नक्शा जमा करना है, बताओ कौन सा कागज़ अधूरा है'],
  ['k03', 'pls issue latest struct drawings to site contractor n update register, revison R3'],
  ['k03', 'ठेकेदार को संशोधित नक्शे जारी करने हैं, सूची भी बना देना'],
  ['k04', 'Corner plot 15x24 m, two roads, residential. How much setback do I have to leave and what height is permitted?'],
  ['k04', 'kya hum is plot pe 4 manzil bana sakte hain? rules dekh ke bolo'],
  ['k05', 'Client wants an offer for interior work of an office, 3500 sqft. Take the old proposal we sent for the bank and change the fees.'],
  ['k05', 'एक नया प्रस्ताव चाहिए, पुराने वाले की तरह, फीस अलग होगी'],
  ['k06', 'Attached are minutes of the site meeting held yesterday. Please create tasks for each person with the due date.'],
  ['k06', 'kal ki baithak ke notes bhej raha hu, sabka kaam alag alag likh do forge me'],
  ['k07', 'Monday morning I need one page: status of every project, what is late, what is due this week'],
  ['k07', 'साप्ताहिक रिपोर्ट तैयार करो, कौन सा प्रोजेक्ट पीछे चल रहा है'],
  ['k08', 'Several tasks are overdue. Please send a polite reminder to each person responsible.'],
  ['k08', 'jin logo ne abhi tak kaam khatam nahi kiya unko yaad dila do bhai'],
  ['k09', 'The structural consultant keeps emailing new drawings. Please collect them all and save them in the right project folder with the revision number.'],
  ['k09', 'salahkar ke mail se saare naksha download karke project folder me rakh do'],
  ['k10', 'Please search for three or four good vendors of aluminium windows around Surat with contact numbers'],
  ['k10', 'वाटरप्रूफिंग के लिए अच्छे डीलर ढूंढ कर दो, पुणे के पास'],
  ['k11', 'Please write to the marble dealers on this list and request their price for 2,000 sq ft, delivery by March'],
  ['k11', 'sabhi vendor ko email karo ki cement ka bhav kya hai'],
  ['k12', 'I have got estimates from Sharma, Khan and Pinto for the same tiling work. Make a comparison in Excel, include GST and delivery'],
  ['k12', 'तीन सप्लायर के रेट आए हैं, बताओ कौन सा सस्ता पड़ेगा'],
  ['k13', 'Visited the site today with the engineer. Notes and 14 photos attached. Please prepare the report.'],
  ['k13', 'aaj ke site visit ke photo aur note bhej diye, ek achhi si report bana dena'],
  ['k14', 'Please draft a letter for our client explaining what is finished, what comes next, and why the slab was delayed'],
  ['k14', 'क्लाइंट पूछ रहे हैं काम कहाँ तक पहुँचा, उनको एक अच्छा सा पत्र लिख दो'],
  ['k15', 'Second stage fee was due on the 5th and the client has still not paid. Prepare a gentle reminder.'],
  ['k15', 'client ne abhi tak bill ka paisa nahi diya, ek mail likh do pyar se'],
  ['k16', 'There are 900 files lying loose in one folder. Please organise them project wise, do not delete anything'],
  ['k16', 'mera desktop bahut gandaa ho gaya hai, sab files ko folder me laga do'],
  ['k17', 'We are pitching the community centre on Friday. Can you make a short PowerPoint with the areas, plans and cost?'],
  ['k17', 'ट्रस्टी लोगों को दिखाने के लिए ८ स्लाइड की पीपीटी चाहिए'],
  ['k18', 'Can you check the town planning authority website every morning and tell me if there is a new circular?'],
  ['k18', 'nagar nigam ki website pe naya notification aaye to mujhe turant batao'],
  ['k19', 'This is only plain text. Please set it properly on our letterhead with headings, same as our other office documents.'],
  ['k19', 'is notice ko hamare office ke style me word me bana do letterhead ke saath'],
  ['k20', 'The farmhouse is finished and looks lovely. Please write something for our Instagram and Facebook pages.'],
  ['k20', 'हमारा नया बना स्कूल फेसबुक पर दिखाना है, एक पोस्ट लिख दो'],
]
const lateNone = [
  'Can you explain what a load bearing wall is?', 'Please read this report aloud', 'Change the due date of the painting task to Monday', 'What time is the site meeting tomorrow?', 'मेरे लिए एक नोट याद रखो: चाबी रवि के पास है', 'client ka phone number kya hai',
  'Search the web for the population of Indore', 'Who sent me the last drawing?', 'इस फाइल का नाम बदल दो', 'Reply to this email and say yes', 'What is written on page 4 of the bylaws?', 'ye kitna hua total: 450 + 780 + 1200',
]

/** Written after the last change to the word lists, counted once. */
const last: ReadonlyArray<readonly [string, string]> = [
  ['k01', 'The gram panchayat has an online form for the building permit. Fill it from the file I uploaded.'], ['k01', 'दमकल विभाग की एनओसी के लिए ऑनलाइन आवेदन करना है'],
  ['k02', 'Is our file complete for tomorrow? Tell me which documents we still have to get.'], ['k02', 'submit karne ke liye kya kya papers lagenge aur kya baki hai'],
  ['k03', 'Send the approved drawings to the site with a transmittal and note it in the register'], ['k04', 'kitna FSI milega is plot pe, road 18 meter ki hai'], ['k04', 'Please verify that my design is within the byelaws'],
  ['k05', 'Reuse our earlier proposal and prepare one for the new client in Kochi'], ['k06', 'मीटिंग के मिनट्स से टास्क बनाने हैं, नाम और तारीख के साथ'], ['k06', 'Read the MOM and give everybody their tasks'],
  ['k07', 'boss ko weekly project report deni hai'], ['k07', 'What is the progress on all running projects?'], ['k08', 'Remind Ravi and the others, their work is overdue'],
  ['k09', 'mail me consultant ki nayi drawing aayi hai, project folder me save kar do'], ['k10', 'We need a good supplier for lift, suggest some near Nashik'], ['k10', 'लकड़ी के दरवाजे कौन बेचता है, दो-तीन सप्लायर खोजकर दो'],
  ['k11', 'Send mails to paint suppliers asking their rate per litre'], ['k12', 'Prepare a comparative statement of the four tenders received'], ['k12', 'ye 3 quotation dekho aur batao sabse sasta kaun'],
  ['k13', 'साइट पर गया था, फोटो और नोट्स डाल दिए हैं, रिपोर्ट चाहिए'], ['k14', 'Inform the client by letter that work is on time and the roof is next'], ['k15', 'Bill abhi tak clear nahi hua client se, reminder bhejna hai'], ['k15', 'Our second invoice has not been paid, draft something firm but kind'],
  ['k16', 'Please clean the shared folder, names are all over the place'], ['k17', 'school ke design ka presentation chahiye kal subah tak'], ['k17', 'Convert this report into slides for the board'],
  ['k18', 'Watch the RERA site and inform me about new circulars'], ['k19', 'Type this on the company letterhead, nicely formatted'], ['k20', 'Our bungalow project got completed, make a LinkedIn post'], ['k20', 'सोशल मीडिया पर डालने के लिए पूरे हुए अस्पताल पर कुछ लिखो'],
]
const lastNone = ['How do I add a new member to a project?', 'Read me the letter from the bank', 'मौसम कैसा है आज', 'Block my calendar on Saturday', 'ye email spam hai kya', 'Correct the spelling in this paragraph', 'Which client has the most projects?', 'photo ka background hata do', 'Tell me a joke', 'When was the last drawing uploaded?']

export const REQUESTS: readonly Request[] = [
  ...Object.entries(fits).flatMap(([k, h]) => (['seen', 'held'] as const).flatMap((half) => h[half].map((say) => ({ say, want: [k], half })))),
  ...(['seen', 'held'] as const).flatMap((half) => none[half].map((say) => ({ say, want: [], half }))),
  ...late.map(([k, say]) => ({ say, want: [k], half: 'late' as const })),
  ...lateNone.map((say) => ({ say, want: [], half: 'late' as const })),
  ...last.map(([k, say]) => ({ say, want: [k], half: 'last' as const })),
  ...lastNone.map((say) => ({ say, want: [], half: 'last' as const })),
]
