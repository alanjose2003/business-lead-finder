# Business categories

The search uses a fixed list of **10 main categories** and **57 subcategories**
(`apps-script/Categories.js`). In the dashboard you pick **All categories**,
or one or more main categories and the subcategories you want inside each.

## How a search runs

A Search Config row made with the category list is split into **steps**, one
per subcategory and source. **Overture Maps is searched first**, then
OpenStreetMap:

```
ov:bakery → osm:bakery → ov:cafe → osm:cafe → ...
```

- Every subcategory has its **own** search: its own source categories, and a
  business-name pattern where a source has no exact category (for example saree
  shops or tuition centres in OpenStreetMap). There is no single generic query.
- `max_results` applies **per subcategory and source** (for example 100 means up
  to 100 from Overture and 100 from OpenStreetMap for each subcategory).
- Overture places that already list a website are counted as `websites_found`
  and remembered in the Processed Index. They never become leads.
- Every other business goes through the same checks as before. "No website"
  results go to **Qualified Leads**. Uncertain results go to **Review
  Required**. A business found earlier, or found by both sources, is skipped as
  a duplicate. The same shop is kept under the first subcategory that finds it.
- Within a main category, the more specific subcategories are searched first:
  those found partly by name, such as Supermarkets before Grocery stores and Tea
  shops before Cafes.
- If a source keeps failing (3 tries) or hits its limit, it is skipped for the
  rest of that search. The other source continues, and the run is marked
  PARTIAL. Errors and a per-subcategory breakdown are in **Execution Logs**
  (`error_message`, `category_breakdown`) and on the dashboard's Executions page.
- Searches with a typed category (rows made before the category list) still
  work as before: OpenStreetMap first, then Overture.

**Radius:** empty means the place's own boundary. 0.5 to 50 km means a circle of
that size around the centre of the place, in both sources.

## Category mapping

All Geoapify keys were checked against the Geoapify Places documentation. All
Overture names were checked against the official Overture taxonomy
(`taxonomy.csv`, release 2026-10-21.0). Name patterns are lower-case regular
expressions; `\b` means a word boundary.

OpenStreetMap has no exact category for several Indian business types: saree
shops, tea shops, juice shops, plumbing, tuition, coaching, computer training,
dance, printing, event planners, tyre shops and auto parts. For these, a
broader category is searched and only names that match are kept, so coverage
depends on shop names. Overture usually has an exact category for them.

### 1. Fashion & Clothing

| Subcategory | OpenStreetMap (Geoapify categories) | Overture Maps (taxonomy categories) |
|---|---|---|
| Textile shops | `commercial.hobby.sewing_and_knitting`, `commercial.clothing`<br>kept when the name matches `textile \| fabric \| handloom \| cloth (house \| centre \| center \| emporium \| store \| mart)` (always kept: `commercial.hobby.sewing_and_knitting`) | `fabric_store`, `fabric_wholesaler`<br>or name matches `textile \| fabric \| handloom` in `clothing_store`, `fashion_and_apparel_store`, `womens_clothing_store`, `mens_clothing_store`, `traditional_clothing`, `arts_crafts_and_hobby_store` |
| Boutiques | `commercial.clothing`<br>kept when the name matches `boutique \| designer \| couture \| bridal` | `fashion_boutique`, `designer_clothing`, `bridal_shop`<br>or name matches `boutique \| designer \| couture` in `clothing_store`, `womens_clothing_store`, `custom_clothing_store`, `fashion_and_apparel_store` |
| Readymade garment shops | `commercial.clothing.clothes`, `commercial.clothing.men`, `commercial.clothing.women`, `commercial.clothing.kids`, `commercial.clothing.sport`, `commercial.clothing.underwear` | `clothing_store`, `mens_clothing_store`, `womens_clothing_store`, `childrens_clothing_store`, `plus_size_clothing_store`, `fashion_and_apparel_store` |
| Saree shops | `commercial.clothing`<br>kept when the name matches `saree \| \bsari \| silks \| kasavu \| pattu` | `saree_shop`, `traditional_clothing`<br>or name matches `saree \| \bsari \| silks \| kasavu \| pattu` in `clothing_store`, `womens_clothing_store`, `fashion_and_apparel_store`, `fabric_store`, `fashion_boutique` |
| Footwear shops | `commercial.clothing.shoes` | `shoe_store`, `orthopedic_shoe_store`, `footwear_wholesaler`<br>or name matches `footwear \| chappal` in `clothing_store`, `fashion_and_apparel_store`, `leather_goods_store` |
| Tailoring shops | `service.tailor` | `tailor`, `sewing_and_alterations`, `custom_clothing_store`<br>or name matches `tailor \| stitching` |

### 2. Retail & Shopping

| Subcategory | OpenStreetMap (Geoapify categories) | Overture Maps (taxonomy categories) |
|---|---|---|
| Grocery stores | `commercial.convenience`, `commercial.food_and_drink.fruit_and_vegetable`, `commercial.food_and_drink.spices`, `commercial.food_and_drink.rice` | `grocery_store`, `convenience_store`, `indian_grocery_store`, `greengrocer`, `food_and_beverage_store`, `organic_grocery_store`<br>or name matches `kirana \| provision` |
| Supermarkets | `commercial.supermarket` | or name matches `supermarket \| super market \| hypermarket \| hyper market \| \bmart\b` in `grocery_store`, `convenience_store`, `food_and_beverage_store`, `indian_grocery_store`, `department_store`, `discount_store` |
| Department stores | `commercial.department_store`, `commercial.discount_store` | `department_store`, `discount_store` |
| Electronics stores | `commercial.elektronics` | `electronics_store`, `appliance_store`, `computer_store`, `electronics_repair_shop` |
| Mobile shops | `commercial.elektronics`<br>kept when the name matches `mobile \| phone \| cellular \| \bcell\b \| gsm` | `mobile_phone_store`, `mobile_phone_accessory_store`, `mobile_phone_repair`<br>or name matches `mobile \| cellular` in `electronics_store`, `electronics_repair_shop` |
| Furniture stores | `commercial.furniture_and_interior` | `furniture_store`, `furniture_accessory_store`, `outdoor_furniture_store`, `furniture_wholesaler` |
| Hardware stores | `commercial.houseware_and_hardware.hardware_and_tools`, `commercial.houseware_and_hardware.doityourself` | `hardware_store`, `hardware_home_and_garden_store` |

### 3. Food & Beverage

| Subcategory | OpenStreetMap (Geoapify categories) | Overture Maps (taxonomy categories) |
|---|---|---|
| Restaurants | `catering.restaurant`, `catering.fast_food`, `catering.food_court` | `restaurant`, `fast_food_restaurant`, `buffet_restaurant`, `cafeteria`, `food_court`<br>any category matching `_restaurant$` |
| Cafes | `catering.cafe` | `cafe`, `coffee_shop` |
| Bakeries | `commercial.food_and_drink.bakery`, `catering.cafe.cake` | `bakery`<br>or name matches `bakery \| bakers \| bakes \| cake` in `cafe`, `dessert_shop`, `casual_eatery`, `food_and_beverage_store` |
| Tea shops | `catering.cafe`<br>kept when the name matches `\btea\b \| chai \| chaya \| chayakada` (always kept: `catering.cafe.tea`) | `tea_room`<br>or name matches `\btea\b \| chai \| chaya \| chayakada` in `cafe`, `coffee_shop`, `casual_eatery`, `food_truck_stand`, `non_alcoholic_beverage_venue`, `restaurant` |
| Juice shops | `catering.cafe`, `commercial.food_and_drink.drinks`<br>kept when the name matches `juice \| shake \| smoothie \| falooda \| \bjus\b` | `smoothie_juice_bar`<br>or name matches `juice \| shake \| smoothie \| falooda` in `cafe`, `non_alcoholic_beverage_venue`, `dessert_shop`, `ice_cream_shop`, `food_truck_stand`, `casual_eatery`, `restaurant` |
| Sweet shops | `commercial.food_and_drink.confectionery`, `commercial.food_and_drink.chocolate` | `indian_sweets_shop`, `candy_store`<br>or name matches `sweets \| mithai \| halwa` in `dessert_shop`, `bakery`, `casual_eatery`, `food_and_beverage_store` |
| Catering services | `catering.restaurant`, `commercial.food_and_drink`<br>kept when the name matches `cater` | `caterer`<br>or name matches `cater` |

### 4. Beauty & Personal Care

| Subcategory | OpenStreetMap (Geoapify categories) | Overture Maps (taxonomy categories) |
|---|---|---|
| Beauty parlours | `service.beauty`<br>kept when the name matches `beauty \| parlou?r \| bridal \| makeover \| makeup \| threading \| herbal` | `beauty_salon`, `skin_care_and_makeup`, `makeup_artist`, `eyebrow_service`, `threading_service`, `waxing`, `esthetician`, `eyelash_service` |
| Hair salons | `service.beauty.hairdresser` | `hair_salon`, `barber`, `hair_stylist`, `mens_grooming_salon`, `kids_hair_salon` |
| Spas | `service.beauty.spa`, `service.beauty.massage` | `spa`, `day_spa`, `health_spa`, `massage_therapy` |
| Nail studios | `service.beauty`<br>kept when the name matches `\bnails?\b` | `nail_salon`<br>or name matches `\bnails?\b` in `beauty_salon`, `personal_or_beauty_service` |
| Cosmetic shops | `commercial.health_and_beauty.cosmetics` | `cosmetics_and_fragrance_store`, `beauty_supply_store`, `personal_care_and_beauty_store` |

### 5. Automotive

| Subcategory | OpenStreetMap (Geoapify categories) | Overture Maps (taxonomy categories) |
|---|---|---|
| Car repair shops | `service.vehicle.repair.car` | `automotive_repair`, `auto_body_shop`, `auto_electrical_repair`, `automotive_service` |
| Bike workshops | `service.vehicle.repair.motorcycle` | `motorcycle_repair`, `motorcycle_service`<br>or name matches `two wheeler \| \bbikes?\b \| motor ?cycle \| scooter` in `automotive_repair`, `automotive_service` |
| Car wash | `service.vehicle.car_wash` | `car_wash`, `auto_detailing` |
| Tyre shops | `service.vehicle.repair`, `commercial.vehicle`<br>kept when the name matches `tyre \| \btires?\b \| wheel \| alignment` | `tire_shop`, `tire_dealer_and_repair`<br>or name matches `tyre \| \btires?\b \| wheel` in `automotive_repair`, `automotive_service`, `auto_parts_store`, `vehicle_parts_store` |
| Auto spare parts | `commercial.vehicle`<br>kept when the name matches `spare \| parts \| accessor \| auto ?mobiles?` | `auto_parts_store`, `motorcycle_parts_store`, `vehicle_parts_store` |

### 6. Construction & Home Services

| Subcategory | OpenStreetMap (Geoapify categories) | Overture Maps (taxonomy categories) |
|---|---|---|
| Electrical shops | `service.electrician`, `commercial.houseware_and_hardware`, `commercial.elektronics`<br>kept when the name matches `electric \| wiring \| lighting \| switch` (always kept: `service.electrician`) | `electrical_supply_store`, `electrician`, `electrical_wholesaler`<br>or name matches `electric` in `hardware_store`, `hardware_home_and_garden_store` |
| Plumbing | `commercial.houseware_and_hardware`<br>kept when the name matches `plumb \| sanitary \| pipes?\b \| bath fittings` | `plumbing`<br>or name matches `plumb \| sanitary` in `hardware_store`, `hardware_home_and_garden_store`, `contractor`, `building_supply_store`, `handyman` |
| Interior designers | `commercial.furniture_and_interior`<br>kept when the name matches `interior \| decor \| modular` (always kept: `commercial.furniture_and_interior.kitchen`) | `interior_design`, `home_decor_store`, `cabinet_sales_service`<br>or name matches `interior` in `contractor`, `furniture_store` |
| Painting | `commercial.houseware_and_hardware.building_materials.paint` | `painting`, `paint_store`<br>or name matches `paints?\b \| painting` in `hardware_store`, `contractor`, `building_supply_store` |
| Building material suppliers | `commercial.houseware_and_hardware.building_materials` | `building_supply_store`, `lumber_store`, `tile_store`, `flooring_store`, `cement_supplier`, `stone_supplier`<br>or name matches `cement \| tiles \| timber \| granite \| steel` in `hardware_store`, `hardware_home_and_garden_store` |
| Furniture makers | `service.carpenter` | `carpenter`, `furniture_manufacturer`, `furniture_repair`, `furniture_reupholstery`<br>or name matches `wood ?works \| carpent` |

### 7. Healthcare

| Subcategory | OpenStreetMap (Geoapify categories) | Overture Maps (taxonomy categories) |
|---|---|---|
| Dental clinics | `healthcare.dentist` | `dental_clinic`, `general_dentistry`, `cosmetic_dentistry`, `pediatric_dentistry`<br>or name matches `dental \| dentist` |
| Medical clinics | `healthcare.clinic_or_praxis` | `primary_care_or_general_clinic`, `walk_in_clinic`, `urgent_care_clinic`, `pediatric_clinic`, `storefront_clinic`, `doctors_office` |
| Physiotherapy | `healthcare.clinic_or_praxis`<br>kept when the name matches `physio \| rehab \| physical therapy` | `physical_therapy`, `physical_medicine_and_rehabilitation`<br>or name matches `physio` |
| Diagnostic labs | `healthcare.clinic_or_praxis`<br>kept when the name matches `\blabs?\b \| laborator \| diagnos \| scans?\b \| patholog \| x-?ray \| imaging` (always kept: `healthcare.clinic_or_praxis.radiology`) | `laboratory_testing`, `diagnostics_imaging_or_lab_service`, `diagnostic_imaging`, `pathology`, `radiology`<br>or name matches `diagnos \| laborator \| \blabs?\b \| scans?\b` in `primary_care_or_general_clinic`, `health_care`, `medical_service` |
| Veterinary clinics | `pet.veterinary` | `veterinarian`, `veterinary_care`, `animal_hospital` |

### 8. Education

| Subcategory | OpenStreetMap (Geoapify categories) | Overture Maps (taxonomy categories) |
|---|---|---|
| Tuition centres | `education`, `office.educational_institution`<br>kept when the name matches `tuition \| tutor \| tutorial \| study cent` | `tutoring_service`, `private_tutor`, `after_school_program`<br>or name matches `tuition \| tutor` in `educational_service`, `specialty_school`, `school`, `academy`, `place_of_learning` |
| Coaching institutes | `education`, `office.educational_institution`<br>kept when the name matches `coaching \| entrance \| competitive \| \bias\b \| \bpsc\b \| neet \| \bjee\b \| bank exam` | `test_preparation`, `civil_examinations_academy`<br>or name matches `coaching \| entrance \| \bias\b \| \bpsc\b \| neet \| \bjee\b` in `educational_service`, `specialty_school`, `academy`, `place_of_learning`, `school` |
| Computer training centres | `education`, `office.educational_institution`<br>kept when the name matches `computer \| software \| programming \| coding \| tally \| \bdtp\b` | `computer_coaching`<br>or name matches `computer \| software \| programming \| coding \| tally` in `vocational_and_technical_school`, `specialty_school`, `educational_service`, `academy`, `place_of_learning` |
| Music schools | `education.music_school` | `music_school`<br>or name matches `music \| sangeeth \| sangeet` in `specialty_school`, `academy`, `educational_service` |
| Dance academies | `education`, `activity`<br>kept when the name matches `dance \| nritya \| nrithya \| natya \| bharatanatyam \| choreo` | `dance_studio`<br>or name matches `dance \| nritya \| nrithya \| natya` in `specialty_school`, `academy`, `educational_service`, `sport_or_fitness_facility`, `fitness_studio` |

### 9. Professional & Local Services

| Subcategory | OpenStreetMap (Geoapify categories) | Overture Maps (taxonomy categories) |
|---|---|---|
| Travel agencies | `service.travel_agency`, `office.travel_agent` | `travel_agent`, `travel_service`, `tour_operator`, `travel_company`, `visa_agent`, `passport_and_visa_service` |
| Real estate agencies | `office.estate_agent`, `service.estate_agent` | `real_estate_agent`, `real_estate_service`, `commercial_real_estate` |
| Photography studios | `service.photographer`, `commercial.hobby.photo` | `photography_service`, `event_photography_service`, `session_photography_service`, `videographer`<br>or name matches `studio \| photo` in `media_service`, `event_or_party_service` |
| Printing shops | `commercial.stationery`, `service.advertising`, `office.advertising_agency`, `office.company`<br>kept when the name matches `print \| xerox \| photostat \| copier \| \bflex \| offset \| graphics \| signs?\b` | `printing_service`, `commercial_printer`, `screen_printing_service`, `t_shirt_printing_service`, `sign_making`<br>or name matches `print \| xerox \| photostat \| flex` |
| Event planners | `office.company`, `office.consulting`, `activity.events_venue`, `commercial.wedding`<br>kept when the name matches `event \| wedding \| decorat \| planner` | `party_and_event_planning`, `event_or_party_service`, `wedding_planning`, `dj_service`, `event_technology_service` |
| Cleaning services | `service.cleaning` | `cleaning_service`, `home_cleaning`, `office_cleaning`, `industrial_cleaning_service`, `carpet_cleaning`, `janitorial_service`, `pest_control_service`, `laundry_service`, `dry_cleaning` |

### 10. Hospitality

| Subcategory | OpenStreetMap (Geoapify categories) | Overture Maps (taxonomy categories) |
|---|---|---|
| Hotels | `accommodation.hotel` | `hotel` |
| Homestays | `accommodation.guest_house`, `accommodation.apartment`, `accommodation.chalet`<br>kept when the name matches `home ?stay \| villa \| cottage \| bungalow \| farm ?stay` | `private_lodging`, `holiday_rental_home`, `cottage`<br>or name matches `home ?stay \| villa \| cottage \| bungalow \| farm ?stay` in `guest_house`, `bed_and_breakfast`, `lodging`, `hotel`, `inn` |
| Resorts | `accommodation.hotel`, `accommodation.chalet`<br>kept when the name matches `resort` | `resort`, `beach_resort`<br>or name matches `resort` in `hotel`, `lodging` |
| Guest houses | `accommodation.guest_house`, `accommodation.hostel` | `guest_house`, `bed_and_breakfast`, `hostel`, `inn` |
| Lodges | `accommodation.motel`, `accommodation.hotel`<br>kept when the name matches `lodge \| lodging \| tourist home \| rest house \| dormitor` (always kept: `accommodation.motel`) | `lodge`, `motel`<br>or name matches `lodge \| lodging \| tourist home` in `hotel`, `lodging`, `inn` |

## Sheet changes

Columns are **added at the end** of each sheet. Nothing is moved, renamed or
overwritten, and existing leads are not changed. The columns are added
automatically on the next run, or straight away by **1. Run setup**.

| Sheet | New columns |
|---|---|
| Qualified Leads, Review Required | `main_category`, `subcategory`, `search_location`, `latitude`, `longitude`, `last_verified` |
| Search Config | `main_categories`, `subcategories`, `radius_meters` |
| Execution Logs | `category_breakdown` |

Existing columns cover the rest of the requested fields:

- **Discovery source** is `source`: `Overture Maps` or `OpenStreetMap via Geoapify`.
- **Website status** is `website_status`.
- `category` holds the subcategory name for new leads, and the typed text for
  older searches.

In Search Config, `main_categories` and `subcategories` hold names separated by
commas, for example `Food & Beverage` and `Bakeries, Cafes`. `All categories`
means everything. A main category with none of its subcategories listed means
all of them. You can edit these cells by hand: an unknown name shows as an
error on the dashboard and the row is not searched.

Older leads have empty `main_category` and `subcategory`. The dashboard works
them out from the old `category` text for its reports and filters, for display
only; the sheet is not changed. Those it cannot match are shown as
"(not categorised)".

## Settings

There are **no new environment variables, Script Properties or secrets**, and
**no paid APIs**. The existing ones are used:

- `GEOAPIFY_API_KEY`: the free plan, 3,000 credits a day.
- `OVERTURE_PROJECT_ID`, `OVERTURE_ENABLED`, `OVERTURE_DISCOVERY`,
  `OVERTURE_MONTHLY_GB` and `OVERTURE_MAX_GB_PER_QUERY`: BigQuery's free
  sandbox, 1 TiB a month. One subcategory query reads about 10 MB.
- Netlify keeps `VITE_API_URL` and `VITE_GOOGLE_CLIENT_ID`. Nothing changes there.

**Cost of "All categories"** for one place: 57 Overture queries (about 0.6 GB of
the free 1,024 GB a month). Geoapify uses at least 57 pages, so 57 credits or
more, plus 1 credit per extra 20 results. The search spreads over several
runs; the automation continues every minute until it is done, and pauses at
the daily Geoapify limit.

## Deploy

1. **Close every open Apps Script editor tab** (or reload it after step 2). An
   old editor tab can save old code over the new code.
2. Push the backend, then update the existing web-app deployment so the URL
   stays the same. Run this from the repository folder:
   ```
   clasp push --force
   clasp update-deployment <deployment ID> -d "10 business categories"
   ```
   The deployment ID is the part of the web-app URL between `/s/` and `/exec`.
   Updating the deployment is required, as described in operations.md →
   Dashboard API: `clasp push` alone does not change the live web app.
3. In the spreadsheet, choose **Lead Finder → 1. Run setup** once. This adds the
   new columns.
4. Dashboard: push `main` to the `release` branch. Netlify builds it.
   ```
   git push origin main:release
   ```

## Test plan: all 10 categories

Test each main category on its own, with real data, before turning on a big
search. Nothing is written to the sheets during these tests.

**A. Live test per category (dashboard).** Search Configuration → a row with
your place (for example Kochi) → the flask icon. Then, for each of the 10 main
categories:

1. Choose the main category and click **Run test**.
2. Check that every subcategory has a result row, with no red error, in both
   columns.
3. Check that the sample names look like that business type (for example
   bakeries under Bakeries).
4. Write down "found" per source. **0 is a real result**: that source has no
   such places there. Only an error is a failure.

The same test runs from the spreadsheet: **Lead Finder → 8. Test categories**.
It writes to Apps Script → Executions and stops before the 6-minute limit. Run
it again to continue with the next category.

**B. One small real run per category.** For each main category:

1. Create a search: one main category, your place, Max results 10.
2. Click **Search now**.
3. When the run finishes, check **Executions**. Status is SUCCESS, and "Results
   per business type" lists every subcategory with Overture and OSM counts.
4. Check **Qualified Leads**. Filter by that main category. Each lead shows its
   subcategory, location and coordinates. No lead has a website.
5. Check **Review Required** for uncertain businesses.
6. Run **Search now** again. Everything is counted as "known" (duplicates) and
   no new rows appear.

| # | Main category | A: live test OK | A: found (Overture / OSM) | B: run status | B: leads | B: review |
|---|---|---|---|---|---|---|
| 1 | Fashion & Clothing | | | | | |
| 2 | Retail & Shopping | | | | | |
| 3 | Food & Beverage | | | | | |
| 4 | Beauty & Personal Care | | | | | |
| 5 | Automotive | | | | | |
| 6 | Construction & Home Services | | | | | |
| 7 | Healthcare | | | | | |
| 8 | Education | | | | | |
| 9 | Professional & Local Services | | | | | |
| 10 | Hospitality | | | | | |

**C. Other checks.**

- **All categories:** create the search with Max results 5 and run it. Expect
  114 steps. It takes several runs, and Executions shows progress ("Step x/114").
- **Radius:** set 2 km. The test and the run only return places within 2 km of
  the centre.
- **Old searches:** an existing typed-category row (for example "Textile shops")
  still runs and still fills leads.
- **Reports:** Overview → Lead reports. The counts by main category,
  subcategory and location add up to the total. "Valid phone" and "public
  email" match the Leads page.
- **Clear filters:** the button empties the category, place and radius choices
  in the search form.
