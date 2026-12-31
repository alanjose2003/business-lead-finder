/**
 * Categories.js
 * ---------------------------------------------------------------
 * The 10 main business categories and their subcategories, and how each
 * subcategory is searched in each data source. One list, used by:
 *   - the dashboard (category picker, reports, filters),
 *   - the search (Overture Maps first, then OpenStreetMap via Geoapify),
 *   - the sheets (main_category and subcategory columns).
 *
 * Every subcategory has its own search, never one generic query, and takes both the shops and the services of its trade
 * (where the sources have such a category):
 *
 *   osm.keys     Geoapify category keys searched (checked against
 *                https://apidocs.geoapify.com/docs/places/ in Dec 2026).
 *   osm.exact    results with one of these keys are always kept.
 *   osm.names    other results are kept only when the business name
 *                matches this pattern (used where OpenStreetMap has no
 *                exact category, e.g. saree shops, tuition centres).
 *
 *   overture.ids    Overture taxonomy names (taxonomy.primary) that always
 *                   match (checked against the official taxonomy.csv,
 *                   release 2026-10-21.0).
 *   overture.names  also match a business whose name matches this pattern,
 *   overture.scope  ...if its Overture category is one of these (empty: any).
 *
 * Name patterns are lower-case regular expressions that work both in
 * JavaScript and in BigQuery (RE2): only | ( ) ? \b \s and plain letters.
 *
 * Order matters a little: when the same shop fits two subcategories, it is
 * kept under the one searched first (the others count it as a duplicate).
 * Within each main category, subcategories found partly by name (the more
 * specific ones) are searched first, see Categories.searchOrder.
 */

const ALL_CATEGORIES_LABEL = 'All categories';

const CATEGORY_CATALOG = [
  {
    id: 'fashion', name: 'Fashion & Clothing',
    aliases: 'fashion|cloth|garment|apparel|textile|boutique|saree|sari|footwear|shoe|tailor',
    subs: [
      {
        id: 'textile', name: 'Textile shops', aliases: 'textile|fabric',
        osm: {
          keys: ['commercial.hobby.sewing_and_knitting', 'commercial.clothing'],
          exact: ['commercial.hobby.sewing_and_knitting'],
          names: 'textile|fabric|handloom|cloth (house|centre|center|emporium|store|mart)', // "silks" is a saree shop
        },
        overture: {
          ids: ['fabric_store', 'fabric_wholesaler'],
          names: 'textile|fabric|handloom',
          scope: ['clothing_store', 'fashion_and_apparel_store', 'womens_clothing_store', 'mens_clothing_store', 'traditional_clothing', 'arts_crafts_and_hobby_store'],
        },
      },
      {
        id: 'boutique', name: 'Boutiques', aliases: 'boutique',
        osm: { keys: ['commercial.clothing'], exact: [], names: 'boutique|designer|couture|bridal' },
        overture: {
          ids: ['fashion_boutique', 'designer_clothing', 'bridal_shop'],
          names: 'boutique|designer|couture',
          scope: ['clothing_store', 'womens_clothing_store', 'custom_clothing_store', 'fashion_and_apparel_store'],
        },
      },
      {
        id: 'readymade', name: 'Readymade garment shops', aliases: 'readymade|ready made|garment|clothing|clothes|apparel',
        osm: {
          keys: ['commercial.clothing.clothes', 'commercial.clothing.men', 'commercial.clothing.women', 'commercial.clothing.kids', 'commercial.clothing.sport', 'commercial.clothing.underwear'],
          exact: [], names: '',
        },
        overture: {
          ids: ['clothing_store', 'mens_clothing_store', 'womens_clothing_store', 'childrens_clothing_store', 'plus_size_clothing_store', 'fashion_and_apparel_store'],
          names: '', scope: [],
        },
      },
      {
        id: 'saree', name: 'Saree shops', aliases: 'saree|sari',
        osm: { keys: ['commercial.clothing'], exact: [], names: 'saree|\\bsari|silks|kasavu|pattu' },
        overture: {
          ids: ['saree_shop', 'traditional_clothing'],
          names: 'saree|\\bsari|silks|kasavu|pattu',
          scope: ['clothing_store', 'womens_clothing_store', 'fashion_and_apparel_store', 'fabric_store', 'fashion_boutique'],
        },
      },
      {
        id: 'footwear', name: 'Footwear shops', aliases: 'footwear|shoe|chappal|sandal',
        osm: { keys: ['commercial.clothing.shoes', 'service.shoemaker'], exact: [], names: '' },
        overture: { ids: ['shoe_store', 'orthopedic_shoe_store', 'footwear_wholesaler', 'shoe_repair'], names: 'footwear|chappal', scope: ['clothing_store', 'fashion_and_apparel_store', 'leather_goods_store'] },
      },
      {
        id: 'tailoring', name: 'Tailoring shops', aliases: 'tailor|stitching|alteration',
        osm: { keys: ['service.tailor'], exact: [], names: '' },
        overture: { ids: ['tailor', 'sewing_and_alterations', 'custom_clothing_store', 'embroidery_and_crochet_store'], names: 'tailor|stitching', scope: [] },
      },
    ],
  },
  {
    id: 'retail', name: 'Retail & Shopping',
    aliases: 'retail|shopping|grocery|supermarket|department|electronic|mobile|furniture|hardware',
    subs: [
      {
        id: 'grocery', name: 'Grocery stores', aliases: 'grocery|groceries|kirana|provision|convenience',
        osm: { keys: ['commercial.convenience', 'commercial.food_and_drink.fruit_and_vegetable', 'commercial.food_and_drink.spices', 'commercial.food_and_drink.rice'], exact: [], names: '' },
        overture: { ids: ['grocery_store', 'convenience_store', 'indian_grocery_store', 'greengrocer', 'food_and_beverage_store', 'organic_grocery_store'], names: 'kirana|provision', scope: [] },
      },
      {
        id: 'supermarket', name: 'Supermarkets', aliases: 'supermarket|hypermarket',
        osm: { keys: ['commercial.supermarket'], exact: [], names: '' },
        overture: {
          ids: [],
          names: 'supermarket|super market|hypermarket|hyper market|\\bmart\\b',
          scope: ['grocery_store', 'convenience_store', 'food_and_beverage_store', 'indian_grocery_store', 'department_store', 'discount_store'],
        },
      },
      {
        id: 'department', name: 'Department stores', aliases: 'department',
        osm: { keys: ['commercial.department_store', 'commercial.discount_store'], exact: [], names: '' },
        overture: { ids: ['department_store', 'discount_store'], names: '', scope: [] },
      },
      {
        id: 'electronics', name: 'Electronics stores', aliases: 'electronic|appliance|computer',
        osm: { keys: ['commercial.elektronics'], exact: [], names: '' }, // "elektronics" is Geoapify's spelling
        overture: { ids: ['electronics_store', 'appliance_store', 'computer_store', 'electronics_repair_shop', 'appliance_repair_service', 'it_service_and_computer_repair', 'washer_and_dryer_repair_service'], names: '', scope: [] },
      },
      {
        id: 'mobile', name: 'Mobile shops', aliases: 'mobile|cell ?phone',
        osm: { keys: ['commercial.elektronics'], exact: [], names: 'mobile|phone|cellular|\\bcell\\b|gsm' },
        overture: { ids: ['mobile_phone_store', 'mobile_phone_accessory_store', 'mobile_phone_repair'], names: 'mobile|cellular', scope: ['electronics_store', 'electronics_repair_shop'] },
      },
      {
        id: 'furniture', name: 'Furniture stores', aliases: 'furniture',
        osm: { keys: ['commercial.furniture_and_interior'], exact: [], names: '' },
        overture: { ids: ['furniture_store', 'furniture_accessory_store', 'outdoor_furniture_store', 'furniture_wholesaler', 'furniture_repair', 'furniture_reupholstery', 'furniture_rental_service'], names: '', scope: [] },
      },
      {
        id: 'hardware', name: 'Hardware stores', aliases: 'hardware',
        osm: { keys: ['commercial.houseware_and_hardware.hardware_and_tools', 'commercial.houseware_and_hardware.doityourself'], exact: [], names: '' },
        overture: { ids: ['hardware_store', 'hardware_home_and_garden_store'], names: '', scope: [] },
      },
    ],
  },
  {
    id: 'food', name: 'Food & Beverage',
    aliases: 'food|beverage|restaurant|eatery|cafe|café|coffee|bakery|bakeries|tea|juice|sweet|cater',
    subs: [
      {
        id: 'restaurant', name: 'Restaurants', aliases: 'restaurant|eatery|dhaba|mess',
        osm: { keys: ['catering.restaurant', 'catering.fast_food', 'catering.food_court'], exact: [], names: '' },
        overture: { ids: ['restaurant', 'fast_food_restaurant', 'buffet_restaurant', 'cafeteria', 'food_court'], idPattern: '_restaurant$', names: '', scope: [] },
      },
      {
        id: 'cafe', name: 'Cafes', aliases: 'cafe|café|coffee',
        osm: { keys: ['catering.cafe'], exact: [], names: '' },
        overture: { ids: ['cafe', 'coffee_shop'], names: '', scope: [] },
      },
      {
        id: 'bakery', name: 'Bakeries', aliases: 'bakery|bakeries|bakers|cake',
        osm: { keys: ['commercial.food_and_drink.bakery', 'catering.cafe.cake'], exact: [], names: '' },
        overture: { ids: ['bakery', 'patisserie_cake_shop', 'custom_cakes_shop', 'cupcake_shop'], names: 'bakery|bakers|bakes|cake', scope: ['cafe', 'dessert_shop', 'casual_eatery', 'food_and_beverage_store'] },
      },
      {
        id: 'tea', name: 'Tea shops', aliases: 'tea shop|tea stall|chai|chaya',
        osm: { keys: ['catering.cafe', 'commercial.food_and_drink.coffee_and_tea'], exact: ['catering.cafe.tea', 'commercial.food_and_drink.coffee_and_tea'], names: '\\btea\\b|chai|chaya|chayakada' },
        overture: { ids: ['tea_room', 'bubble_tea_shop', 'coffee_and_tea_supplies'], names: '\\btea\\b|chai|chaya|chayakada', scope: ['cafe', 'coffee_shop', 'casual_eatery', 'food_truck_stand', 'non_alcoholic_beverage_venue', 'restaurant'] },
      },
      {
        id: 'juice', name: 'Juice shops', aliases: 'juice|shake|smoothie',
        osm: { keys: ['catering.cafe', 'commercial.food_and_drink.drinks'], exact: [], names: 'juice|shake|smoothie|falooda|\\bjus\\b' },
        overture: { ids: ['smoothie_juice_bar'], names: 'juice|shake|smoothie|falooda', scope: ['cafe', 'non_alcoholic_beverage_venue', 'dessert_shop', 'ice_cream_shop', 'food_truck_stand', 'casual_eatery', 'restaurant'] },
      },
      {
        id: 'sweets', name: 'Sweet shops', aliases: 'sweet|mithai|confection',
        osm: { keys: ['commercial.food_and_drink.confectionery', 'commercial.food_and_drink.chocolate'], exact: [], names: '' },
        overture: { ids: ['indian_sweets_shop', 'candy_store'], names: 'sweets|mithai|halwa', scope: ['dessert_shop', 'bakery', 'casual_eatery', 'food_and_beverage_store'] },
      },
      {
        id: 'catering', name: 'Catering services', aliases: 'cater',
        osm: { keys: ['catering.restaurant', 'commercial.food_and_drink'], exact: [], names: 'cater' },
        overture: { ids: ['caterer'], names: 'cater', scope: [] },
      },
    ],
  },
  {
    id: 'beauty', name: 'Beauty & Personal Care',
    aliases: 'beauty|salon|parlour|parlor|hair|barber|spa|nail|cosmetic',
    subs: [
      {
        id: 'parlour', name: 'Beauty parlours', aliases: 'beauty parlou?r|beauty salon|parlou?r|makeup|bridal',
        osm: { keys: ['service.beauty'], exact: [], names: 'beauty|parlou?r|bridal|makeover|makeup|threading|herbal' },
        overture: { ids: ['beauty_salon', 'skin_care_and_makeup', 'makeup_artist', 'eyebrow_service', 'threading_service', 'waxing', 'esthetician', 'eyelash_service'], names: '', scope: [] },
      },
      {
        id: 'hair', name: 'Hair salons', aliases: 'hair|barber|salon',
        osm: { keys: ['service.beauty.hairdresser'], exact: [], names: '' },
        overture: { ids: ['hair_salon', 'barber', 'hair_stylist', 'mens_grooming_salon', 'kids_hair_salon', 'hair_supply_store', 'hair_extensions', 'wig_hairpiece_service'], names: '', scope: [] },
      },
      {
        id: 'spa', name: 'Spas', aliases: '\\bspa\\b|massage|ayurveda',
        osm: { keys: ['service.beauty.spa', 'service.beauty.massage'], exact: [], names: '' },
        overture: { ids: ['spa', 'day_spa', 'health_spa', 'massage_therapy'], names: '', scope: [] },
      },
      {
        id: 'nail', name: 'Nail studios', aliases: 'nail',
        osm: { keys: ['service.beauty'], exact: [], names: '\\bnails?\\b' },
        overture: { ids: ['nail_salon'], names: '\\bnails?\\b', scope: ['beauty_salon', 'personal_or_beauty_service'] },
      },
      {
        id: 'cosmetics', name: 'Cosmetic shops', aliases: 'cosmetic',
        osm: { keys: ['commercial.health_and_beauty.cosmetics'], exact: [], names: '' },
        overture: { ids: ['cosmetics_and_fragrance_store', 'beauty_supply_store', 'personal_care_and_beauty_store'], names: '', scope: [] },
      },
    ],
  },
  {
    id: 'automotive', name: 'Automotive',
    aliases: 'automotive|auto|car|bike|motorcycle|two wheeler|tyre|tire|garage|mechanic|workshop',
    subs: [
      {
        id: 'car_repair', name: 'Car repair shops', aliases: 'car repair|garage|mechanic|car service',
        osm: { keys: ['service.vehicle.repair.car'], exact: [], names: '' },
        overture: { ids: ['automotive_repair', 'auto_body_shop', 'auto_electrical_repair', 'automotive_service', 'brake_service_and_repair', 'engine_repair_service', 'transmission_repair', 'auto_glass_service', 'auto_upholstery'], names: '', scope: [] },
      },
      {
        id: 'bike_workshop', name: 'Bike workshops', aliases: 'bike|motorcycle|two wheeler|scooter',
        osm: { keys: ['service.vehicle.repair.motorcycle'], exact: [], names: '' },
        overture: { ids: ['motorcycle_repair', 'motorcycle_service', 'motorcycle_parts_store', 'motorcycle_dealer'], names: 'two wheeler|\\bbikes?\\b|motor ?cycle|scooter', scope: ['automotive_repair', 'automotive_service'] },
      },
      {
        id: 'car_wash', name: 'Car wash', aliases: 'car wash|detailing',
        osm: { keys: ['service.vehicle.car_wash'], exact: [], names: '' },
        overture: { ids: ['car_wash', 'auto_detailing'], names: '', scope: [] },
      },
      {
        id: 'tyre', name: 'Tyre shops', aliases: 'tyre|tire',
        osm: { keys: ['service.vehicle.repair', 'commercial.vehicle'], exact: [], names: 'tyre|\\btires?\\b|wheel|alignment' },
        overture: { ids: ['tire_shop', 'tire_dealer_and_repair', 'wheel_and_rim_repair'], names: 'tyre|\\btires?\\b|wheel', scope: ['automotive_repair', 'automotive_service', 'auto_parts_store', 'vehicle_parts_store'] },
      },
      {
        id: 'auto_parts', name: 'Auto spare parts', aliases: 'spare|auto parts|accessor',
        osm: { keys: ['commercial.vehicle'], exact: [], names: 'spare|parts|accessor|auto ?mobiles?' },
        overture: { ids: ['auto_parts_store', 'motorcycle_parts_store', 'vehicle_parts_store'], names: '', scope: [] },
      },
    ],
  },
  {
    id: 'construction', name: 'Construction & Home Services',
    aliases: 'construction|electrical|electrician|plumb|interior|paint|building material|carpent|furniture maker',
    subs: [
      {
        id: 'electrical', name: 'Electrical shops', aliases: 'electrical|electrician',
        osm: { keys: ['service.electrician', 'commercial.houseware_and_hardware', 'commercial.elektronics'], exact: ['service.electrician'], names: 'electric|wiring|lighting|switch' },
        overture: { ids: ['electrical_supply_store', 'electrician', 'electrical_wholesaler'], names: 'electric', scope: [], minConfidence: 0.3,
          exclude: 'kseb|electricity (board|office)|electric(al)? (vehicle|scooter|bike)|auto ?electric' },
      },
      {
        id: 'plumbing', name: 'Plumbing', aliases: 'plumb|sanitary',
        osm: { keys: ['commercial.houseware_and_hardware', 'commercial.furniture_and_interior.bathroom'], exact: ['commercial.furniture_and_interior.bathroom'], names: 'plumb|sanitary|pipes?\\b|bath fittings' },
        overture: { ids: ['plumbing', 'bathroom_fixture_store', 'kitchen_and_bath_store', 'water_heater_installation_repair', 'bathroom_remodeling', 'bathtub_and_sink_repair'], names: 'plumb|sanitary', scope: ['hardware_store', 'hardware_home_and_garden_store', 'contractor', 'building_supply_store', 'handyman'] },
      },
      {
        id: 'interior', name: 'Interior designers', aliases: 'interior|decor',
        osm: { keys: ['commercial.furniture_and_interior'], exact: ['commercial.furniture_and_interior.kitchen'], names: 'interior|decor|modular' },
        overture: { ids: ['interior_design', 'home_decor_store', 'cabinet_sales_service'], names: 'interior', scope: ['contractor', 'furniture_store'] },
      },
      {
        id: 'painting', name: 'Painting', aliases: 'paint',
        osm: { keys: ['commercial.houseware_and_hardware.building_materials.paint'], exact: [], names: '' },
        overture: { ids: ['painting', 'paint_store', 'wallpaper_store', 'wallpaper_installer'], names: 'paints?\\b|painting', scope: ['hardware_store', 'contractor', 'building_supply_store'] },
      },
      {
        id: 'building_materials', name: 'Building material suppliers', aliases: 'building material|cement|tiles|steel|timber',
        osm: { keys: ['commercial.houseware_and_hardware.building_materials'], exact: [], names: '' },
        overture: { ids: ['building_supply_store', 'lumber_store', 'tile_store', 'flooring_store', 'cement_supplier', 'stone_supplier', 'flooring_contractor', 'masonry_contractor', 'masonry_concrete', 'roofing', 'waterproofing', 'iron_and_steel_store'], names: 'cement|tiles|timber|granite|steel', scope: ['hardware_store', 'hardware_home_and_garden_store'] },
      },
      {
        id: 'furniture_maker', name: 'Furniture makers', aliases: 'furniture maker|carpent|woodwork',
        osm: { keys: ['service.carpenter'], exact: [], names: '' },
        overture: { ids: ['carpenter', 'furniture_manufacturer', 'furniture_repair', 'furniture_reupholstery', 'woodworking_supply_store', 'furniture_assembly'], names: 'wood ?works|carpent', scope: [] },
      },
    ],
  },
  {
    id: 'healthcare', name: 'Healthcare',
    aliases: 'health|clinic|dental|dentist|doctor|physio|diagnostic|lab|veterinar|pet clinic|\\bhospitals?\\b|pharmac|chemist|drug ?store|medical',
    subs: [
      {
        id: 'hospital', name: 'Hospitals', aliases: '^(?!.*(animal|\\bpet\\b)).*\\bhospitals?\\b', // not "hospitality"
        osm: { keys: ['healthcare.hospital'], exact: [], names: '' },
        overture: {
          ids: ['hospital', 'general_hospital', 'specialty_hospital', 'childrens_hospital', 'long_term_care_hospital', 'psychiatric_hospital', 'rehabilitation_hospital', 'veterans_hospital'],
          names: '\\bhospitals?\\b', scope: ['health_care', 'medical_service', 'primary_care_or_general_clinic'],
          exclude: 'animal|veterinar|\\bpet\\b',
        },
      },
      {
        id: 'pharmacy', name: 'Medical shops', aliases: 'pharmac|chemist|drug ?store|medical ?(shop|store)',
        osm: { keys: ['healthcare.pharmacy', 'commercial.health_and_beauty.pharmacy', 'commercial.chemist', 'commercial.health_and_beauty.medical_supply'], exact: [], names: '' },
        overture: { ids: ['pharmacy', 'drugstore', 'pharmacy_and_drug_store', 'medical_supply_store'], names: 'pharmacy|pharmacies|medicals\\b', scope: ['health_care', 'medical_service', 'specialty_store', 'convenience_store'] },
      },
      {
        id: 'dental', name: 'Dental clinics', aliases: 'dental|dentist',
        osm: { keys: ['healthcare.dentist'], exact: [], names: '' },
        overture: { ids: ['dental_clinic', 'general_dentistry', 'cosmetic_dentistry', 'pediatric_dentistry', 'dental_supply_store'], names: 'dental|dentist', scope: [] },
      },
      {
        id: 'medical', name: 'Medical clinics', aliases: 'clinic|doctor|medical(?! ?(shop|store))',
        osm: { keys: ['healthcare.clinic_or_praxis'], exact: [], names: '' },
        overture: { ids: ['primary_care_or_general_clinic', 'walk_in_clinic', 'urgent_care_clinic', 'pediatric_clinic', 'storefront_clinic', 'doctors_office'], names: '', scope: [] },
      },
      {
        id: 'physio', name: 'Physiotherapy', aliases: 'physio|rehab',
        osm: { keys: ['healthcare.clinic_or_praxis'], exact: [], names: 'physio|rehab|physical therapy' },
        overture: { ids: ['physical_therapy', 'physical_medicine_and_rehabilitation'], names: 'physio', scope: [] },
      },
      {
        id: 'diagnostic', name: 'Diagnostic labs', aliases: 'diagnostic|laborator|\\blab\\b|scan',
        osm: { keys: ['healthcare.clinic_or_praxis'], exact: ['healthcare.clinic_or_praxis.radiology'], names: '\\blabs?\\b|laborator|diagnos|scans?\\b|patholog|x-?ray|imaging' },
        overture: { ids: ['laboratory_testing', 'diagnostics_imaging_or_lab_service', 'diagnostic_imaging', 'pathology', 'radiology'], names: 'diagnos|laborator|\\blabs?\\b|scans?\\b', scope: ['primary_care_or_general_clinic', 'health_care', 'medical_service'] },
      },
      {
        id: 'veterinary', name: 'Veterinary clinics', aliases: 'veterinar|pet clinic|animal hospital',
        osm: { keys: ['pet.veterinary'], exact: [], names: '' },
        overture: { ids: ['veterinarian', 'veterinary_care', 'animal_hospital'], names: '', scope: [] },
      },
    ],
  },
  {
    id: 'education', name: 'Education',
    aliases: 'education|tuition|coaching|institute|training|music school|dance|academy',
    subs: [
      {
        id: 'tuition', name: 'Tuition centres', aliases: 'tuition|tutor',
        osm: { keys: ['education', 'office.educational_institution'], exact: [], names: 'tuition|tutor|tutorial|study cent' },
        overture: { ids: ['tutoring_service', 'private_tutor', 'after_school_program'], names: 'tuition|tutor', scope: ['educational_service', 'specialty_school', 'school', 'academy', 'place_of_learning'] },
      },
      {
        id: 'coaching', name: 'Coaching institutes', aliases: 'coaching|entrance|competitive exam',
        // not "academy" / "institute": music and dance schools use them too
        osm: { keys: ['education', 'office.educational_institution'], exact: [], names: 'coaching|entrance|competitive|\\bias\\b|\\bpsc\\b|neet|\\bjee\\b|bank exam' },
        overture: { ids: ['test_preparation', 'civil_examinations_academy'], names: 'coaching|entrance|\\bias\\b|\\bpsc\\b|neet|\\bjee\\b', scope: ['educational_service', 'specialty_school', 'academy', 'place_of_learning', 'school'] },
      },
      {
        id: 'computer_training', name: 'Computer training centres', aliases: 'computer training|computer cent|computer institute|it training',
        osm: { keys: ['education', 'office.educational_institution'], exact: [], names: 'computer|software|programming|coding|tally|\\bdtp\\b' },
        overture: { ids: ['computer_coaching'], names: 'computer|software|programming|coding|tally', scope: ['vocational_and_technical_school', 'specialty_school', 'educational_service', 'academy', 'place_of_learning'] },
      },
      {
        id: 'music_school', name: 'Music schools', aliases: 'music',
        osm: { keys: ['education.music_school'], exact: [], names: '' },
        overture: { ids: ['music_school'], names: 'music|sangeeth|sangeet', scope: ['specialty_school', 'academy', 'educational_service'] },
      },
      {
        id: 'dance', name: 'Dance academies', aliases: 'dance',
        osm: { keys: ['education', 'activity'], exact: [], names: 'dance|nritya|nrithya|natya|bharatanatyam|choreo' },
        overture: { ids: ['dance_studio'], names: 'dance|nritya|nrithya|natya', scope: ['specialty_school', 'academy', 'educational_service', 'sport_or_fitness_facility', 'fitness_studio'] },
      },
    ],
  },
  {
    id: 'services', name: 'Professional & Local Services',
    aliases: 'travel|real estate|estate agent|property|photo|printing|print|event|cleaning',
    subs: [
      {
        id: 'travel', name: 'Travel agencies', aliases: 'travel|tour',
        osm: { keys: ['service.travel_agency', 'office.travel_agent'], exact: [], names: '' },
        overture: { ids: ['travel_agent', 'travel_service', 'tour_operator', 'travel_company', 'visa_agent', 'passport_and_visa_service'], names: '', scope: [] },
      },
      {
        id: 'real_estate', name: 'Real estate agencies', aliases: 'real estate|estate agent|property|realtor',
        osm: { keys: ['office.estate_agent', 'service.estate_agent'], exact: [], names: '' },
        overture: { ids: ['real_estate_agent', 'real_estate_service', 'commercial_real_estate'], names: '', scope: [] },
      },
      {
        id: 'photography', name: 'Photography studios', aliases: 'photo|studio',
        osm: { keys: ['service.photographer', 'commercial.hobby.photo'], exact: [], names: '' },
        overture: { ids: ['photography_service', 'event_photography_service', 'session_photography_service', 'videographer'], names: 'studio|photo', scope: ['media_service', 'event_or_party_service'] },
      },
      {
        id: 'printing', name: 'Printing shops', aliases: 'print|xerox|copy|flex',
        osm: { keys: ['commercial.stationery', 'service.advertising', 'office.advertising_agency', 'office.company'], exact: [], names: 'print|xerox|photostat|copier|\\bflex|offset|graphics|signs?\\b' },
        overture: { ids: ['printing_service', 'commercial_printer', 'screen_printing_service', 't_shirt_printing_service', 'sign_making'], names: 'print|xerox|photostat|flex', scope: [] },
      },
      {
        id: 'events', name: 'Event planners', aliases: 'event|wedding plan|decorat',
        osm: { keys: ['office.company', 'office.consulting', 'activity.events_venue', 'commercial.wedding'], exact: [], names: 'event|wedding|decorat|planner' },
        overture: { ids: ['party_and_event_planning', 'event_or_party_service', 'wedding_planning', 'dj_service', 'event_technology_service'], names: '', scope: [] },
      },
      {
        id: 'cleaning', name: 'Cleaning services', aliases: 'clean|laundry|dry clean|pest',
        osm: { keys: ['service.cleaning'], exact: [], names: '' },
        overture: { ids: ['cleaning_service', 'home_cleaning', 'office_cleaning', 'industrial_cleaning_service', 'carpet_cleaning', 'janitorial_service', 'pest_control_service', 'laundry_service', 'dry_cleaning'], names: '', scope: [] },
      },
    ],
  },
  {
    id: 'hospitality', name: 'Hospitality',
    aliases: 'hospitality|hotel|homestay|home stay|resort|guest ?house|lodge|lodging',
    subs: [
      {
        id: 'hotel', name: 'Hotels', aliases: 'hotel',
        osm: { keys: ['accommodation.hotel'], exact: [], names: '' },
        overture: { ids: ['hotel'], names: '', scope: [] },
      },
      {
        id: 'homestay', name: 'Homestays', aliases: 'home ?stay|villa|cottage',
        osm: { keys: ['accommodation.guest_house', 'accommodation.apartment', 'accommodation.chalet'], exact: [], names: 'home ?stay|villa|cottage|bungalow|farm ?stay' },
        overture: { ids: ['private_lodging', 'holiday_rental_home', 'cottage'], names: 'home ?stay|villa|cottage|bungalow|farm ?stay', scope: ['guest_house', 'bed_and_breakfast', 'lodging', 'hotel', 'inn'] },
      },
      {
        id: 'resort', name: 'Resorts', aliases: 'resort',
        osm: { keys: ['accommodation.hotel', 'accommodation.chalet'], exact: [], names: 'resort' },
        overture: { ids: ['resort', 'beach_resort'], names: 'resort', scope: ['hotel', 'lodging'] },
      },
      {
        id: 'guest_house', name: 'Guest houses', aliases: 'guest ?house|hostel|bed and breakfast',
        osm: { keys: ['accommodation.guest_house', 'accommodation.hostel'], exact: [], names: '' },
        overture: { ids: ['guest_house', 'bed_and_breakfast', 'hostel', 'inn'], names: '', scope: [] },
      },
      {
        id: 'lodge', name: 'Lodges', aliases: 'lodge|lodging|motel',
        osm: { keys: ['accommodation.motel', 'accommodation.hotel'], exact: ['accommodation.motel'], names: 'lodge|lodging|tourist home|rest house|dormitor' },
        overture: { ids: ['lodge', 'motel'], names: 'lodge|lodging|tourist home', scope: ['hotel', 'lodging', 'inn'] },
      },
    ],
  },
];

const Categories = {
  ALL: ALL_CATEGORIES_LABEL,

  mains() {
    return CATEGORY_CATALOG;
  },

  /** { main, sub } for a subcategory id, or null. */
  find(subId) {
    for (let i = 0; i < CATEGORY_CATALOG.length; i++) {
      const main = CATEGORY_CATALOG[i];
      for (let j = 0; j < main.subs.length; j++) {
        if (main.subs[j].id === subId) return { main: main, sub: main.subs[j] };
      }
    }
    return null;
  },

  mainById_(text) {
    const t = Util.str(text).toLowerCase();
    return CATEGORY_CATALOG.find(function (m) { return m.id === t || m.name.toLowerCase() === t; }) || null;
  },

  subByText_(text) {
    const t = Util.str(text).toLowerCase();
    for (let i = 0; i < CATEGORY_CATALOG.length; i++) {
      const s = CATEGORY_CATALOG[i].subs.find(function (x) { return x.id === t || x.name.toLowerCase() === t; });
      if (s) return s;
    }
    return null;
  },

  splitList_(value) {
    if (Array.isArray(value)) return value.map(Util.str).filter(Boolean);
    return Util.str(value).split(/\s*[,;\n]\s*/).map(Util.str).filter(Boolean);
  },

  /**
   * Turns the Search Config cells (ids or names, comma-separated) into the
   * list of subcategory ids to search. A main category with none of its
   * subcategories listed means all of them. "All categories" means all.
   * Returns { all, mains: [ids], subs: [ids, in search order], unknown: [text] }.
   */
  expand(mainsValue, subsValue) {
    const mainTexts = Categories.splitList_(mainsValue);
    const subTexts = Categories.splitList_(subsValue);
    const unknown = [];
    const all = mainTexts.some(function (t) { return /^all( categories)?$/i.test(t); }) ||
      subTexts.some(function (t) { return /^all( categories)?$/i.test(t); });

    const chosenSubs = [];
    subTexts.forEach(function (t) {
      if (/^all( categories)?$/i.test(t)) return;
      const s = Categories.subByText_(t);
      if (!s) unknown.push(t);
      else if (chosenSubs.indexOf(s.id) === -1) chosenSubs.push(s.id);
    });
    const chosenMains = [];
    mainTexts.forEach(function (t) {
      if (/^all( categories)?$/i.test(t)) return;
      const m = Categories.mainById_(t);
      if (!m) unknown.push(t);
      else if (chosenMains.indexOf(m.id) === -1) chosenMains.push(m.id);
    });
    // A subcategory also selects its main category
    chosenSubs.forEach(function (id) {
      const f = Categories.find(id);
      if (chosenMains.indexOf(f.main.id) === -1) chosenMains.push(f.main.id);
    });

    const subs = [];
    CATEGORY_CATALOG.forEach(function (m) {
      if (!all && chosenMains.indexOf(m.id) === -1) return;
      const listed = m.subs.filter(function (s) { return chosenSubs.indexOf(s.id) !== -1; });
      const use = all || !listed.length ? m.subs : listed;
      Categories.searchOrder(use).forEach(function (s) { subs.push(s.id); });
    });
    return {
      all: all,
      mains: all ? CATEGORY_CATALOG.map(function (m) { return m.id; }) : chosenMains,
      subs: subs,
      unknown: unknown,
    };
  },

  /**
   * Subcategories found partly by name go first: they are the more specific
   * ones (e.g. Supermarkets before Grocery stores, Tea shops before Cafes).
   */
  searchOrder(subs) {
    const specific = function (s) { return Boolean(s.osm.names) || !s.overture.ids.length; };
    return subs.filter(specific).concat(subs.filter(function (s) { return !specific(s); }));
  },

  /** Short text for the business_category cell, e.g. "Food & Beverage: Bakeries, Cafes". */
  label(selection) {
    if (selection.all) return ALL_CATEGORIES_LABEL;
    const parts = [];
    CATEGORY_CATALOG.forEach(function (m) {
      if (selection.mains.indexOf(m.id) === -1) return;
      const picked = m.subs.filter(function (s) { return selection.subs.indexOf(s.id) !== -1; });
      parts.push(picked.length === m.subs.length ? m.name
        : m.name + ': ' + picked.map(function (s) { return s.name; }).join(', '));
    });
    const text = parts.join('; ');
    return text.length > 250 ? text.slice(0, 247) + '...' : text;
  },

  /** Canonical cell values for the Search Config sheet (names, readable when edited by hand). */
  cells(selection) {
    if (selection.all) return { main_categories: ALL_CATEGORIES_LABEL, subcategories: '' };
    const mains = CATEGORY_CATALOG.filter(function (m) { return selection.mains.indexOf(m.id) !== -1; });
    const subs = [];
    mains.forEach(function (m) {
      const picked = m.subs.filter(function (s) { return selection.subs.indexOf(s.id) !== -1; });
      if (picked.length !== m.subs.length) picked.forEach(function (s) { subs.push(s.name); });
    });
    return {
      main_categories: mains.map(function (m) { return m.name; }).join(', '),
      subcategories: subs.join(', '),
    };
  },

  /**
   * Best guess of { main, sub } (names, '' when unsure) for free text such
   * as an old business_category like "Bakeries" or "Textile shops".
   */
  classifyText(text) {
    const t = Util.str(text).toLowerCase();
    if (!t) return { main: '', sub: '' };
    Categories.memo_ = Categories.memo_ || {};
    if (!Categories.memo_[t]) Categories.memo_[t] = Categories.classify_(t);
    return Categories.memo_[t];
  },

  classify_(t) {
    const exact = Categories.subByText_(t);
    if (exact) { const f = Categories.find(exact.id); return { main: f.main.name, sub: f.sub.name }; }
    const subHits = [];
    CATEGORY_CATALOG.forEach(function (m) {
      m.subs.forEach(function (s) { if (new RegExp(s.aliases, 'i').test(t)) subHits.push({ main: m, sub: s }); });
    });
    const mainsHit = subHits.map(function (h) { return h.main.id; })
      .filter(function (v, i, all) { return all.indexOf(v) === i; });
    if (subHits.length === 1) return { main: subHits[0].main.name, sub: subHits[0].sub.name };
    if (mainsHit.length === 1) return { main: subHits[0].main.name, sub: '' };
    const m = CATEGORY_CATALOG.filter(function (x) { return new RegExp(x.aliases, 'i').test(t); });
    return m.length === 1 ? { main: m[0].name, sub: '' } : { main: '', sub: '' };
  },

  /** What the dashboard needs: names plus what each subcategory searches. */
  publicCatalog() {
    return CATEGORY_CATALOG.map(function (m) {
      return {
        id: m.id, name: m.name,
        subs: m.subs.map(function (s) {
          return {
            id: s.id, name: s.name,
            osm_keys: s.osm.keys, osm_names: s.osm.names || '',
            overture_ids: s.overture.ids, overture_pattern: s.overture.idPattern || '',
            overture_names: s.overture.names || '',
          };
        }),
      };
    });
  },
};
