export type Priority = "HIGH" | "MEDIUM" | "LOW" | "";

export type Lead = {
  business_id: string; business_name: string; category: string; phone: string; email: string;
  address: string; city: string; district: string; state: string; country: string; website_url: string;
  website_status: string; lead_priority: Priority; source: string; source_url: string;
  discovered_at: string; last_updated: string; lead_status: string; find_contact_url: string;
  verification_notes: string; social_links: string;
};

export type ReviewItem = Omit<Lead, "lead_priority" | "lead_status"> & { review_status: string };

export type SearchConfig = {
  config_id: string; business_category: string; target_city: string; target_district: string;
  target_state: string; country: string; search_keywords: string; max_results: number; enabled: boolean;
  last_executed: string | null; next_execution: string | null; errors: string[];
};

export type ExecutionStatus = "RUNNING" | "SUCCESS" | "PARTIAL" | "FAILED";

export type ExecutionLog = {
  execution_id: string; execution_start: string; execution_end: string; category: string;
  location: string; total_discovered: number; total_processed: number; websites_found: number;
  no_website_found: number; review_required: number; new_leads_inserted: number; duplicates_skipped: number;
  failed_records: number; execution_status: ExecutionStatus; config_id: string; error_message: string;
};

export type Automation = {
  enabled: boolean; schedule: string; triggers: string[]; credits_used_today: number;
  job_in_progress: { execution_id: string; config_id: string; processed_so_far: number; note: string } | null;
};

export type Overview = {
  totals: {
    businesses_checked: number; total_discovered: number; qualified_leads: number; with_website: number;
    without_website: number; review_pending: number; review_total: number;
  };
  leads_by_priority: Partial<Record<"HIGH" | "MEDIUM" | "LOW" | "(blank)", number>>;
  leads_by_status: Record<string, number>;
  executions: { total: number; success: number; partial: number; failed: number; running: number };
  latest_execution: ExecutionLog | null;
  automation: Automation;
};

export type Facets = {
  categories: string[]; cities: string[]; priorities: string[];
  lead_statuses: string[]; review_statuses: string[];
};

export type Paged<T> = { items: T[]; total: number; page: number; pageSize: number; facets: Facets };

export type ListParams = {
  search?: string; category?: string; city?: string; priority?: string; status?: string;
  review_status?: string; sortBy?: string; sortDir?: "asc" | "desc"; page?: number; pageSize?: number;
};

export type Settings = {
  schedule: string; schedules: string[]; daily_credit_budget: number; batch_size: number;
  search_radius_meters: number; automation: Automation;
};

export type UpdateReviewResult = { moved_to: "Qualified Leads" | ""; lead?: Lead; review?: ReviewItem };

/** A place suggested by the place picker (searchPlaces action). */
export type PlaceOption = {
  place_id: string; name: string; label: string;
  type: "city" | "suburb" | "district" | "county" | "state";
  target_city: string; target_district: string; target_state: string; country: string;
  lat: number; lon: number;
};
