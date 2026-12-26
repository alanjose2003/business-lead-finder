export type Priority = "HIGH" | "MEDIUM" | "LOW" | "";

export type Lead = {
  business_id: string; business_name: string; category: string; phone: string; email: string;
  address: string; city: string; district: string; state: string; country: string; website_url: string;
  website_status: string; lead_priority: Priority; source: string; source_url: string;
  discovered_at: string; last_updated: string; lead_status: string; find_contact_url: string;
  verification_notes: string; social_links: string;
  /** Who found it (the owner of the search); blank on leads from before attribution. */
  discovered_by_name?: string; discovered_by_email?: string;
  // Added with the category list (empty on older leads)
  main_category?: string; subcategory?: string; search_location?: string;
  latitude?: number | ""; longitude?: number | ""; last_verified?: string;
  // Follow-up reminders (empty on leads that never had one)
  remarks?: string; follow_up_date?: string; alert_enabled?: boolean; alert_email?: string;
  reminder_status?: string; notification_status?: string;
};

/** A due follow-up shown in the notification bell (the signed-in user's alerts only). */
export type FollowUpItem = {
  business_id: string; business_name: string; category: string; phone: string;
  follow_up_date: string; remarks: string; overdue: boolean; read: boolean; reminder_status: string;
};
/** items = still to do (today or missed); done = finished ones (kept for the notification history). */
export type FollowUpList = { today: string; unread: number; items: FollowUpItem[]; done?: FollowUpItem[]; disabled?: boolean };

/** Follow-up Notification Settings (per user). Reminders go to the sign-in email. */
export type NotificationSettings = { enabled: boolean; dashboard: boolean; email: boolean; recipient: string };

export type ReviewItem = Omit<Lead, "lead_priority" | "lead_status"> & { review_status: string };

/** A business found to have a website (phone/email only when it also went through review). */
export type WebsiteItem = {
  business_id: string; business_name: string; website_url: string; main_category: string; subcategory: string;
  category: string; phone: string; email: string; city: string; state: string; search_location: string;
  review_status: string; discovered_at: string;
};

/** Overview filter: shared by the three cards and their popups. */
export type OverviewFilters = {
  main_category: string; subcategory: string; city: string; status: string; priority: "" | "HIGH" | "MEDIUM" | "LOW";
  website: "" | "with" | "without"; group: "" | "qualified" | "review" | "website";
  /** Administrators only: the account that found the lead (an email), or "__none__" for leads from before attribution. */
  discovered_by?: string;
};

export type SearchConfig = {
  config_id: string; business_category: string; target_city: string; target_district: string;
  target_state: string; country: string; search_keywords: string; max_results: number; enabled: boolean;
  last_executed: string | null; next_execution: string | null; errors: string[];
  /** Category list (Categories.js). Empty subcategories: a free-text business_category search. */
  all_categories: boolean; main_categories: string[]; subcategories: string[];
  /** 0 = the place's own boundary */
  radius_meters: number;
};

export type CategorySub = {
  id: string; name: string; osm_keys: string[]; osm_names: string;
  overture_ids: string[]; overture_pattern: string; overture_names: string;
};
export type CategoryMain = { id: string; name: string; subs: CategorySub[] };
export type CategoryCatalog = { all_label: string; mains: CategoryMain[] };

type SourceTest =
  | { ok: true; rows: number; candidates: number; with_website: number; with_phone: number; mb?: number; name_filter?: string;
      samples: { name: string; phone: string; note: string }[] }
  | { ok: false; error: string };

export type CategoryTestResult = {
  main: string; name: string; location: string; radius_meters: number; seconds: number;
  credits_used_today: number; overture_gb_this_month: number | null;
  results: { sub: string; name: string; skipped?: string; overture?: SourceTest; osm?: SourceTest }[];
};

export type ExecutionStatus = "RUNNING" | "SUCCESS" | "PARTIAL" | "FAILED";

export type ExecutionLog = {
  run_by_name?: string; owner_email?: string;
  execution_id: string; execution_start: string; execution_end: string; category: string;
  location: string; total_discovered: number; total_processed: number; websites_found: number;
  no_website_found: number; review_required: number; new_leads_inserted: number; duplicates_skipped: number;
  failed_records: number; execution_status: ExecutionStatus; config_id: string; error_message: string;
  category_breakdown?: string;
};

export type Automation = {
  enabled: boolean; schedule: string; triggers: string[]; credits_used_today: number;
  /** Schedule the installed trigger was made for, and how many schedule triggers exist. */
  installed_schedule?: string; scheduled_triggers?: number;
  /** A manual run is waiting for Google to start it. */
  queued?: boolean;
  job_in_progress: { execution_id: string; config_id: string; processed_so_far: number; note: string } | null;
};

export type Overview = {
  totals: {
    businesses_checked: number; total_discovered: number; qualified_leads: number; with_website: number;
    without_website: number; review_pending: number; review_total: number;
  };
  /** Values for the Overview filter (from all records). */
  filter_options?: { cities: string[]; lead_statuses: string[]; priorities?: string[] };
  leads_by_priority: Partial<Record<"HIGH" | "MEDIUM" | "LOW" | "(blank)", number>>;
  leads_by_status: Record<string, number>;
  executions: { total: number; success: number; partial: number; failed: number; running: number };
  latest_execution: ExecutionLog | null;
  automation: Automation;
  reports?: Reports;
};

export type Reports = {
  total_leads: number; without_website: number; with_valid_phone: number; with_public_email: number;
  by_main_category: { name: string; count: number }[];
  by_subcategory: { main_category: string; name: string; count: number }[];
  by_location: { name: string; count: number }[];
};

export type Facets = {
  categories: string[]; cities: string[]; priorities: string[];
  lead_statuses: string[]; review_statuses: string[];
  main_categories?: string[]; subcategories?: string[];
  assigned_lead_statuses?: string[];
};

export type Paged<T> = { items: T[]; total: number; page: number; pageSize: number; facets: Facets };

export type ListParams = {
  search?: string; category?: string; main_category?: string; subcategory?: string; city?: string; priority?: string; status?: string;
  review_status?: string; discovered_by?: string; website?: "with" | "without" | ""; sortBy?: string; sortDir?: "asc" | "desc"; page?: number; pageSize?: number;
};

export type Settings = {
  schedule: string; schedules: string[]; daily_credit_budget: number; batch_size: number;
  search_radius_meters: number; auto_social_discovery?: boolean; automation: Automation;
};

export type SocialPlatform = "instagram" | "facebook" | "linkedin" | "youtube" | "tiktok" | "twitter" | "pinterest";
export type SocialVerificationStatus = "Verified" | "Needs Review" | "Not Found" | "Discovery Failed";
export type SocialTaskStatus = "Queued" | "Processing" | "Completed" | "Failed" | "Cancelled";

export type SocialProfile = {
  profile_id: string;
  business_id: string;
  business_name: string;
  platform: SocialPlatform;
  profile_url: string;
  username: string;
  confidence_score: number;
  verification_status: SocialVerificationStatus;
  discovery_method: string;
  discovered_at: string;
  last_checked_at: string;
};

export type SocialTask = {
  task_id: string;
  business_id: string;
  business_name?: string;
  task_status: SocialTaskStatus;
  attempt_count: number;
  created_at: string;
  started_at: string;
  completed_at: string;
  error_message: string;
};

export type SocialSummary = {
  total_businesses_processed: number;
  profiles_discovered: number;
  verified_profiles: number;
  needs_review: number;
  businesses_not_found: number;
  not_found_records: number;
  failed_tasks: number;
  active_tasks: number;
  /** Added with automatic discovery; absent on an older backend. */
  auto_enabled?: boolean;
  queued_tasks?: number;
  processing_tasks?: number;
  completed_tasks?: number;
};

export type SocialBusiness = {
  business_id: string;
  business_name: string;
  category: string;
  city: string;
  location: string;
  address: string;
  website_url: string;
  phone: string;
  record_source: string;
  social_status: string;
  profiles: SocialProfile[];
  latest_task: SocialTask | null;
};

export type UpdateReviewResult = { moved_to: "Qualified Leads" | ""; lead?: Lead; review?: ReviewItem };

/** A place suggested by the place picker (searchPlaces action). */
export type PlaceOption = {
  place_id: string; name: string; label: string;
  type: "city" | "suburb" | "district" | "county" | "state";
  target_city: string; target_district: string; target_state: string; country: string;
  lat: number; lon: number;
};

/** A named Overview filter selection (see apps-script/SavedFilters.js). */
/** The search (discovery) part of a saved filter: the fields of the search form. */
export type SavedDiscovery = {
  config_id: string; custom: boolean; business_category: string; search_keywords: string;
  all: boolean; mains: string[]; subs: string[];
  target_city: string; target_district: string; target_state: string; country: string;
  radius_km: string; max_results: string; enabled: boolean;
  /** the exact place picked on the map ("" = typed/none) */
  place_id?: string;
};
/** Overview filters plus, optionally, the search to run. Older saved filters have no discovery. */
export type SavedFilterValue = OverviewFilters & { discovery?: SavedDiscovery };
export type SavedFilter = { filter_id: string; name: string; filter: SavedFilterValue; created_at: string; updated_at: string };
