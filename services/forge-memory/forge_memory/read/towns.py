"""Which state a district or larger town lies in. Written down by AI from general knowledge, not from an official list. It is only used to keep a question
away from the rules of the wrong state, never as a source. A name that two states have is left out by code."""

from __future__ import annotations

import re
from collections import Counter

TOWNS = {
    "Andhra Pradesh": "Alluri Sitharama Raju, Anakapalli, Anantapur, Ananthapuramu, Annamayya, Rayachoti, Bapatla, Chittoor, Amalapuram, Konaseema, Rajahmundry, Rajamahendravaram, Eluru, Guntur, Kakinada, "
                      "Machilipatnam, Kurnool, Nandyal, Vijayawada, Narasaraopet, Palnadu, Parvathipuram, Ongole, Prakasam, Nellore, Puttaparthi, Srikakulam, Tirupati, Visakhapatnam, Vizag, Vizianagaram, Bhimavaram, "
                      "Kadapa, Cuddapah, Amaravati Capital, Tenali, Proddatur, Hindupur, Madanapalle, Gudivada, Tadepalligudem, Chirala, Adoni, Guntakal, Dharmavaram, Narsapuram, Gajuwaka, Mangalagiri",
    "Arunachal Pradesh": "Itanagar, Naharlagun, Tawang, Bomdila, Ziro, Pasighat, Along, Aalo, Tezu, Roing, Changlang, Khonsa, Longding, Namsai, Daporijo, Seppa, Yingkiong, Anini",
    "Assam": "Guwahati, Dispur, Kamrup, Barpeta, Bongaigaon, Silchar, Cachar, Mangaldoi, Darrang, Dhemaji, Dhubri, Dibrugarh, Goalpara, Golaghat, Hailakandi, Hojai, Jorhat, Diphu, Karimganj, Kokrajhar, "
             "Lakhimpur North, Morigaon, Nagaon, Nalbari, Sivasagar, Sonitpur, Tezpur, Tinsukia, Udalguri, Majuli, Biswanath Chariali, Haflong, Baksa, Chirang",
    "Bihar": "Araria, Arwal, Banka, Begusarai, Bhagalpur, Bhojpur, Arrah, Buxar, Darbhanga, Motihari, Gaya, Gopalganj, Jamui, Jehanabad, Kaimur, Bhabua, Katihar, Khagaria, Kishanganj, Lakhisarai, Madhepura, Madhubani, "
             "Munger, Muzaffarpur, Nalanda, Bihar Sharif, Nawada, Patna, Purnia, Rohtas, Sasaram, Saharsa, Samastipur, Saran, Chhapra, Sheikhpura, Sheohar, Sitamarhi, Siwan, Supaul, Vaishali Hajipur, Hajipur, Bettiah, "
             "Danapur, Bodh Gaya, Rajgir",
    "Chhattisgarh": "Raipur, Nava Raipur, Naya Raipur, Durg, Bhilai, Korba, Raigarh, Rajnandgaon, Jagdalpur, Bastar, Ambikapur, Surguja, Dhamtari, Mahasamund, Kanker, Kondagaon, Narayanpur, Sukma, Dantewada, Janjgir, "
                    "Champa, Mungeli, Kabirdham, Kawardha, Bemetara, Balod, Baloda Bazar, Gariaband, Jashpur, Koriya, Surajpur, Gaurela, Pendra, Sakti, Sarangarh, Manendragarh",
    "Goa": "Panaji, Panjim, Margao, Madgaon, Mapusa, Vasco, Vasco da Gama, Ponda, Bicholim, Curchorem, Canacona, Quepem, Pernem, Valpoi, Sanquelim, Calangute, Candolim, Porvorim, Mormugao, Bardez, Tiswadi, Salcete",
    "Gujarat": "Ahmedabad, Amreli, Anand, Modasa, Aravalli, Palanpur, Banaskantha, Bharuch, Bhavnagar, Botad, Chhota Udaipur, Dahod, Ahwa, Dang, Khambhalia, Gandhinagar, Veraval, Gir Somnath, Jamnagar, Junagadh, Nadiad, "
               "Kheda, Bhuj, Kutch, Kachchh, Gandhidham, Lunawada, Mehsana, Morbi, Rajpipla, Navsari, Godhra, Patan, Porbandar, Rajkot, Himatnagar, Surat, Surendranagar, Vyara, Tapi, Vadodara, Baroda, Valsad, Vapi, "
               "Ankleshwar, Dwarka Gujarat, GIFT City, Sanand, Dholera",
    "Haryana": "Ambala, Bhiwani, Charkhi Dadri, Faridabad, Fatehabad, Gurugram, Gurgaon, Hisar, Jhajjar, Jind, Kaithal, Karnal, Kurukshetra, Mahendragarh, Narnaul, Nuh, Mewat, Palwal, Panchkula, Panipat, Rewari, Rohtak, "
               "Sirsa, Sonipat, Sonepat, Yamunanagar, Manesar, Bahadurgarh, Hansi, Thanesar",
    "Himachal Pradesh": "Chamba, Kangra, Dharamshala, Dharamsala, Kinnaur, Reckong Peo, Kullu, Manali, Keylong, Lahaul, Mandi, Shimla, Sirmaur, Nahan, Solan, Una, Palampur, Baddi, Nalagarh, Kasauli, Parwanoo, Sundernagar, Dalhousie",
    "Jharkhand": "Bokaro, Chatra, Deoghar, Dhanbad, Dumka, Jamshedpur, Garhwa, Giridih, Godda, Gumla, Hazaribagh, Hazaribag, Jamtara, Khunti, Koderma, Latehar, Lohardaga, Pakur, Palamu, Daltonganj, Medininagar, Ramgarh, "
                 "Ranchi, Sahibganj, Seraikela, Simdega, Chaibasa, Adityapur",
    "Karnataka": "Bagalkot, Ballari, Bellary, Belagavi, Belgaum, Bengaluru, Bangalore, Bidar, Chamarajanagar, Chikkaballapur, Chikkamagaluru, Chikmagalur, Chitradurga, Mangaluru, Mangalore, Davanagere, Davangere, Dharwad, "
                 "Hubballi, Hubli, Gadag, Hassan, Haveri, Kalaburagi, Gulbarga, Kodagu, Madikeri, Coorg, Kolar, Koppal, Mandya, Mysuru, Mysore, Raichur, Ramanagara, Shivamogga, Shimoga, Tumakuru, Tumkur, Udupi, Karwar, "
                 "Vijayapura, Yadgir, Hosapete, Hospet, Whitefield, Yelahanka, Devanahalli, Anekal, Nelamangala, Hoskote",
    "Kerala": "Alappuzha, Alleppey, Ernakulam, Kochi, Cochin, Idukki, Munnar, Kannur, Kasaragod, Kollam, Quilon, Kottayam, Kozhikode, Calicut, Malappuram, Palakkad, Pathanamthitta, Thiruvananthapuram, Trivandrum, Thrissur, "
              "Trichur, Wayanad, Kalpetta, Guruvayur, Aluva, Kakkanad, Manjeri, Thalassery",
    "Madhya Pradesh": "Agar Malwa, Alirajpur, Anuppur, Ashoknagar, Balaghat, Barwani, Betul, Bhind, Bhopal, Burhanpur, Chhatarpur, Chhindwara, Damoh, Datia, Dewas, Dhar, Dindori, Guna, Gwalior, Harda, Indore, Jabalpur, Jhabua, "
                      "Katni, Khandwa, Khargone, Mandla, Mandsaur, Morena, Narmadapuram, Hoshangabad, Narsinghpur, Neemuch, Niwari, Panna, Raisen, Rajgarh, Ratlam, Rewa, Sagar, Satna, Sehore, Seoni, Shahdol, Shajapur, "
                      "Sheopur, Shivpuri, Sidhi, Singrauli, Tikamgarh, Ujjain, Umaria, Vidisha, Khajuraho, Pithampur, Mhow, Itarsi",
    "Maharashtra": "Ahmednagar, Ahilyanagar, Akola, Amravati, Chhatrapati Sambhajinagar, Beed, Bhandara, Buldhana, Chandrapur, Dharashiv, Osmanabad, Dhule, Gadchiroli, Gondia, Hingoli, Jalgaon, Jalna, Kolhapur, Latur, Mumbai, "
                   "Bombay, Nagpur, Nanded, Nandurbar, Nashik, Nasik, Palghar, Parbhani, Pune, Poona, Raigad, Alibag, Ratnagiri, Sangli, Satara, Sindhudurg, Solapur, Thane, Wardha, Washim, Yavatmal, Navi Mumbai, "
                   "Pimpri Chinchwad, Pimpri-Chinchwad, Kalyan, Dombivli, Vasai, Virar, Panvel, Lonavala, Mahabaleshwar, Bhiwandi, Ulhasnagar, Malegaon, Baramati, Ichalkaranji, Mira Bhayandar",
    "Manipur": "Imphal, Bishnupur Manipur, Chandel, Churachandpur, Senapati, Tamenglong, Thoubal, Ukhrul, Kakching, Kangpokpi, Jiribam, Noney, Pherzawl, Tengnoupal, Moreh",
    "Meghalaya": "Shillong, Tura, Jowai, Nongstoin, Nongpoh, Williamnagar, Baghmara, Resubelpara, Mairang, Khliehriat, Cherrapunji, Sohra, Mawkyrwat, Ampati",
    "Mizoram": "Aizawl, Lunglei, Champhai, Kolasib, Lawngtlai, Mamit, Saiha, Siaha, Serchhip, Hnahthial, Khawzawl, Saitual",
    "Nagaland": "Kohima, Dimapur, Mokokchung, Tuensang, Wokha, Zunheboto, Phek, Kiphire, Longleng, Peren, Noklak, Chumoukedima, Tseminyu, Niuland",
    "Odisha": "Angul, Balangir, Bolangir, Balasore, Bargarh, Bhadrak, Boudh, Cuttack, Deogarh, Dhenkanal, Paralakhemundi, Gajapati, Ganjam, Berhampur, Brahmapur, Jagatsinghpur, Jajpur, Jharsuguda, Bhawanipatna, Kalahandi, "
              "Phulbani, Kandhamal, Kendrapara, Keonjhar, Kendujhar, Bhubaneswar, Khordha, Koraput, Malkangiri, Baripada, Mayurbhanj, Nabarangpur, Nayagarh, Nuapada, Puri, Rayagada, Sambalpur, Subarnapur, Sonepur, "
              "Sundargarh, Rourkela, Paradip",
    "Punjab": "Amritsar, Barnala, Bathinda, Faridkot, Fatehgarh Sahib, Fazilka, Ferozepur, Firozpur, Gurdaspur, Hoshiarpur, Jalandhar, Kapurthala, Ludhiana, Malerkotla, Mansa, Moga, Muktsar, Pathankot, Patiala, Rupnagar, Ropar, "
              "Mohali, SAS Nagar, Sangrur, Nawanshahr, Tarn Taran, Zirakpur, Kharar, Phagwara, Khanna, Dera Bassi, New Chandigarh, Abohar, Batala, Rajpura",
    "Rajasthan": "Ajmer, Alwar, Banswara, Baran, Barmer, Bharatpur, Bhilwara, Bikaner, Bundi, Chittorgarh, Churu, Dausa, Dholpur, Dungarpur, Hanumangarh, Jaipur, Jaisalmer, Jalore, Jhalawar, Jhunjhunu, Jodhpur, Karauli, Kota, "
                 "Nagaur, Pali, Rajsamand, Sawai Madhopur, Sikar, Sirohi, Sri Ganganagar, Ganganagar, Tonk, Udaipur, Mount Abu, Bhiwadi, Neemrana, Beawar, Kishangarh, Pushkar, Nathdwara, Balotra, Phalodi",
    "Sikkim": "Gangtok, Namchi, Gyalshing, Geyzing, Mangan, Pakyong, Soreng, Rangpo, Singtam, Ravangla, Jorethang, Pelling",
    "Tamil Nadu": "Ariyalur, Chengalpattu, Chennai, Madras, Coimbatore, Cuddalore, Dharmapuri, Dindigul, Erode, Kallakurichi, Kancheepuram, Kanchipuram, Nagercoil, Kanyakumari, Karur, Krishnagiri, Madurai, Mayiladuthurai, "
                  "Nagapattinam, Namakkal, Udhagamandalam, Ooty, Nilgiris, Perambalur, Pudukkottai, Ramanathapuram, Ranipet, Salem, Sivaganga, Tenkasi, Thanjavur, Theni, Thoothukudi, Tuticorin, Tiruchirappalli, Trichy, "
                  "Tirunelveli, Tirupattur, Tiruppur, Tiruvallur, Tiruvannamalai, Tiruvarur, Vellore, Viluppuram, Villupuram, Virudhunagar, Hosur, Kodaikanal, Kumbakonam, Sriperumbudur, Avadi, Tambaram, Coonoor",
    "Telangana": "Adilabad, Bhadradri Kothagudem, Kothagudem, Hanamkonda, Hyderabad, Secunderabad, Jagtial, Jangaon, Bhupalpally, Gadwal, Kamareddy, Karimnagar, Khammam, Asifabad, Mahabubabad, Mahabubnagar, Mahbubnagar, "
                 "Mancherial, Medak, Medchal, Malkajgiri, Mulugu, Nagarkurnool, Nalgonda, Narayanpet, Nirmal, Nizamabad, Peddapalli, Sircilla, Ranga Reddy, Rangareddy, Sangareddy, Siddipet, Suryapet, Vikarabad, Wanaparthy, "
                 "Warangal, Bhuvanagiri, Bhongir, Yadadri, Gachibowli, HITEC City, Kukatpally, Ramagundam, Miryalaguda, Shamshabad, Zaheerabad, Bhadrachalam",
    "Tripura": "Agartala, Dharmanagar, Kailashahar, Ambassa, Khowai, Belonia, Bishalgarh, Sonamura, Teliamura, Sabroom, Melaghar, Kumarghat, Ranirbazar, Mohanpur Tripura",
    "Uttar Pradesh": "Agra, Aligarh, Prayagraj, Allahabad, Ambedkar Nagar, Akbarpur, Amethi, Amroha, Auraiya, Ayodhya, Faizabad, Azamgarh, Baghpat, Bahraich, Ballia, Banda, Barabanki, Bareilly, Basti, Bhadohi, Bijnor, Budaun, "
                     "Badaun, Bulandshahr, Chandauli, Chitrakoot, Deoria, Etah, Etawah, Farrukhabad, Fatehpur, Firozabad, Noida, Greater Noida, Gautam Buddha Nagar, Ghaziabad, Ghazipur, Gonda, Gorakhpur, Hapur, Hardoi, Hathras, "
                     "Orai, Jalaun, Jaunpur, Jhansi, Kannauj, Kanpur, Kasganj, Kaushambi, Kushinagar, Lakhimpur Kheri, Lalitpur, Lucknow, Maharajganj, Mahoba, Mainpuri, Mathura, Vrindavan, Mau, Meerut, Mirzapur, Moradabad, "
                     "Muzaffarnagar, Pilibhit, Rae Bareli, Raebareli, Rampur, Saharanpur, Sambhal, Sant Kabir Nagar, Shahjahanpur, Shamli, Shravasti, Siddharthnagar, Sitapur, Sonbhadra, Sultanpur, Unnao, Varanasi, Banaras, "
                     "Kashi, Jewar, Modinagar, Loni",
    "Uttarakhand": "Almora, Bageshwar, Gopeshwar, Chamoli, Champawat, Dehradun, Dehra Dun, Haridwar, Hardwar, Nainital, Haldwani, Pauri, Pithoragarh, Rudraprayag, Tehri, Udham Singh Nagar, Rudrapur, Uttarkashi, Rishikesh, "
                   "Mussoorie, Roorkee, Kashipur, Kotdwar, Ramnagar Nainital, Joshimath, Vikasnagar",
    "West Bengal": "Alipurduar, Bankura, Birbhum, Suri, Cooch Behar, Coochbehar, Balurghat, Darjeeling, Darjiling, Hooghly, Howrah, Jalpaiguri, Jhargram, Kalimpong, Kolkata, Calcutta, Malda, Murshidabad, Berhampore, Krishnanagar, "
                   "Nadia, Barasat, Asansol, Durgapur, Bardhaman, Burdwan, Midnapore, Medinipur, Tamluk, Haldia, Purulia, Raiganj, Siliguri, Bidhannagar, Salt Lake, New Town Kolkata, Rajarhat, Kharagpur, Digha, Barrackpore",
    "Andaman and Nicobar Islands": "Port Blair, Sri Vijaya Puram, Car Nicobar, Mayabunder, Diglipur, Havelock, Swaraj Dweep, Neil Island",
    "Dadra and Nagar Haveli and Daman and Diu": "Silvassa, Daman, Diu, Khanvel, Naroli",
    "Delhi": "New Delhi, Dwarka Delhi, Rohini, Karol Bagh, Connaught Place, Saket, Vasant Kunj, Narela, Najafgarh, Shahdara, Lajpat Nagar, Chandni Chowk",
    "Jammu and Kashmir": "Srinagar, Jammu, Anantnag, Baramulla, Bandipora, Budgam, Doda, Ganderbal, Kathua, Kishtwar, Kulgam, Kupwara, Poonch, Pulwama, Rajouri, Ramban, Reasi, Samba, Shopian, Udhampur, Gulmarg, Pahalgam, Katra",
    "Ladakh": "Leh, Kargil, Nubra, Zanskar, Drass",
    "Lakshadweep": "Kavaratti, Agatti, Minicoy, Amini, Andrott, Kalpeni",
    "Puducherry": "Pondicherry, Yanam, Mahe, Karaikal, Auroville, Ozhukarai, Villianur",
}
TWICE = {"aurangabad", "bilaspur", "hamirpur", "pratapgarh", "balrampur", "bijapur", "una", "mandi", "mansa", "patan", "champa", "anand", "banda", "sagar", "mau", "along", "guna", "dang", "khanna", "katra", "leh ladakh",
         "udaipur", "raigarh", "salem", "pali", "suri", "kashi", "kota"}  # two states have it, or it is an ordinary word or name too
_ALL = [(name.strip().lower(), state) for state, names in TOWNS.items() for name in names.split(",")]
_TIMES = Counter(name for name, _ in _ALL)
STATE_OF = {name: state for name, state in _ALL if _TIMES[name] == 1 and name not in TWICE}


def state_of(town: str) -> str:
    """The state of a well-known town or district; empty when it is not known for sure."""
    name = re.sub(r"\s+", " ", re.sub(r"\b(?:district|city|town|municipal corporation|nagar nigam|municipality)\b", " ", town.lower())).strip(" ,.")
    return STATE_OF.get(name, "")
