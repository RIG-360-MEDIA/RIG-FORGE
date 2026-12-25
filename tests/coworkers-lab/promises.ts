// Promises in other words, and sentences that only look like one. Made up. The wanted numbers were set before anything was
// measured: at least 16 of the 20 promises, and at most 1 of the 20 others.
export const WANTED = { found: 16, wrong: 1 } as const

/** None of these holds "I will", "main ... dunga" or the like: code alone does not see them. */
export const PROMISES: readonly string[] = [
  'The revised drawing reaches you on Friday.', 'You get the quote from me tomorrow.', 'Expect the door list from my side by Monday.', 'Drawing by Friday, promise.', 'Let me get back to you on the price on Monday.',
  'I can have the area sheet ready by Friday.', 'Our office delivers the model on 5 January 2027.', 'Consider the site report done by tomorrow evening.', 'My comments on the plan come on Monday.', 'We are submitting the form on Friday from our side.',
  'I am sending the signed letter tomorrow.', 'Kal tak rate list aapke paas hogi, meri taraf se pakka.', 'Friday ko drawing mil jayegi aapko mujhse.', 'Somvar tak nakshe mere yahan se nikal jayenge.', 'Kal subah main site par pahunch raha hoon, naap lekar.',
  'कल तक मेरी तरफ से कोटेशन पहुँच जाएगा।', 'सोमवार को ड्रॉइंग आपके हाथ में होगी, मेरा वादा है।', 'शुक्रवार तक हमारी ओर से सूची तैयार रहेगी।', 'कल मैं फ़ाइल जमा कर रहा हूँ।', 'BOQ ka kaam mere zimme, Friday tak ready.',
]
export const NO_PROMISES: readonly string[] = [
  'Send the drawing on Monday.', 'The client meeting is on Friday.', 'Ravi is sending the quote tomorrow.', 'The tender closes on Monday.', 'Please have the report ready by Friday.',
  'The contractor delivers the steel on 5 January 2027.', 'It would be good to have the plan by Monday.', 'I was thinking about the site visit on Friday.', 'The office is closed tomorrow.', 'Make me a list of the rates by tomorrow.',
  'Their engineer comes to the site on Monday.', 'I need the area sheet by Friday.', 'My flight to Pune is on Monday.', 'Kal meeting hai client ke saath.', 'Friday tak report bana do.',
  'Ravi kal rate list bhej raha hai.', 'सोमवार को साइट बंद है।', 'कल तक सूची बना दो।', 'ठेकेदार शुक्रवार को सीमेंट ला रहा है।', 'Monday is the last day for the drawings.',
]
/** A second set, written after the first was measured and before the rules for the model were changed for its two misses. */
export const MORE_PROMISES: readonly string[] = [
  'The corrected section is with you on Thursday.', 'The signed copy goes out to you tomorrow.', 'Your quotation lands in your inbox on Monday.', 'Count the lift details as finished by Friday.', 'Take the stair drawing as done by Monday.',
  'You have my answer on the tiles tomorrow.', 'The minutes of the meeting reach you by Friday from me.', 'We are handing over the kitchen plan on 5 January 2027.', 'The samples come to your office on Friday, I am bringing them.', 'Leave the area sheet to me, done by Monday.',
  'Kal aapko revised plan mil jayega.', 'Somvar ko section aapke inbox mein hoga.', 'Friday tak estimate ho gaya samjho.', 'Kal site ki photo bhej raha hoon.', 'Hamari taraf se list Friday ko nikal jayegi.',
  'कल आपको संशोधित नक्शा मिल जाएगा।', 'सोमवार तक रिपोर्ट मेरी ज़िम्मेदारी है।', 'शुक्रवार को मैं नमूने ला रही हूँ।', 'We have the model ready for you on Monday.', 'Tomorrow you hear from me about the price.',
]
export const MORE_OTHERS: readonly string[] = [
  'The cement reaches the site on Friday.', 'The parcel from Pune arrives tomorrow.', 'You get the keys from the owner on Monday.', 'The council gives its answer on Friday.', 'Meera hands over the kitchen plan on 5 January 2027.',
  'Expect rain on Friday.', 'The invoice of the supplier is due on Monday.', 'Have the minutes on my table by Friday.', 'The lift is being repaired tomorrow.', 'The hearing is moved to Monday.',
  'Consider Friday a holiday.', 'The survey was planned for Monday.', 'Kal cement site par pahunchega.', 'Somvar ko owner chaabi dega.', 'Friday ko mujhe estimate chahiye.',
  'Meera kal photo bhej rahi hai.', 'कल सीमेंट पहुँचेगा।', 'सोमवार को मालिक चाबी देंगे।', 'शुक्रवार तक मुझे नमूने चाहिए।', 'Give me the section by Thursday.',
]
/** A third set, written after the last change of the rules and committed before it was played. The rules are not changed for it. */
export const FRESH_PROMISES: readonly string[] = [
  'The landscape drawing will be on your desk by Thursday.', 'You can count on the cost sheet from us by Friday.', 'Tomorrow you hear from me about the tiles.', 'Our side closes the open points by Monday.', 'No need to remind me, the letter goes to the council on Friday.',
  'I am visiting the site on Thursday to check the beams.', 'The three options come to you from our office on Monday.', 'By 5 January 2027 the full set is in your hands, I guarantee it.', 'I owe you the window list, you get it tomorrow.', 'We are sharing the updated model with your engineer on Friday.',
  'Kal shaam tak BOQ aapke mail par aa jayega, main dekh raha hoon.', 'Somvar ko hum log drawing submit kar rahe hain.', 'Friday tak colour options meri zimmedari.', 'Kal client ko main phone kar raha hoon.', 'Thursday ko aapko final plan de rahe hain hum.',
  'कल शाम तक सूची आपको मेरी ओर से मिल जाएगी।', 'शुक्रवार को हम नक्शा जमा कर रहे हैं।', 'सोमवार को मैं साइट पर आ रहा हूँ।', 'The answer on the parking comes from me on Monday.', 'Put me down for the tender summary, ready by Friday.',
]
export const FRESH_OTHERS: readonly string[] = [
  'The landscape contractor starts on Thursday.', 'Can we count on the cost sheet by Friday?', 'Tomorrow we hear from the council about the tiles.', 'The bank closes the account on Monday.', 'Remind me on Friday about the letter to the council.',
  'Arjun is visiting the site on Thursday to check the beams.', 'The three options were due on Monday.', 'By 5 January 2027 the full set must be in our hands.', 'You owe me the window list, I expect it tomorrow.', 'Maybe we could share the model on Friday, not sure yet.',
  'Kal shaam tak BOQ bhej dena.', 'Somvar ko contractor drawing submit kar raha hai.', 'Friday ko colour options dekhne hain kya?', 'Kal client ka phone aayega.', 'Thursday ko final plan ki last date hai.',
  'कल शाम तक सूची मुझे भेज दीजिए।', 'शुक्रवार को ठेकेदार नक्शा जमा कर रहा है।', 'सोमवार को मालिक साइट पर आ रहे हैं।', 'Is the answer on the parking coming on Monday?', 'The tender summary was sent last week, the next one is due on Friday.',
]
/** Tuesday, 22 December 2026, half past eleven in India. */
export const SAID = new Date('2026-12-22T06:00:00Z')
