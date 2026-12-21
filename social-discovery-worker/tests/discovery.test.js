import assert from "node:assert/strict";
import test from "node:test";
import { createDiscoveryQueue } from "../src/queue.js";
import { scoreProfileCandidate } from "../src/profileMatcher.js";
import { validatePublicUrl } from "../src/security.js";
import { createApp } from "../src/server.js";
import { extractSocialProfile, extractUniqueProfiles } from "../src/socialExtractor.js";
import { discoverBusinessSocials } from "../src/worker.js";

function noopSheets() {
  return {
    isConfigured: () => false,
    getBusinessById: async () => null,
    getProfilesByBusinessId: async () => [],
    upsertProfiles: async (_bid, _name, profiles) => ({ saved: profiles.length, profiles }),
    upsertTask: async (task) => task,
  };
}

test("1. Business with website and social media links -> Verified high confidence", async () => {
  const biz = {
    business_id: "biz_1",
    business_name: "Creztio Cafe",
    category: "Cafe",
    location: "Kochi, Kerala",
    city: "Kochi",
    website_url: "https://creztiocafe.com",
  };

  const res = await discoverBusinessSocials(biz, {
    withPage: async (_t, fn) => fn({}),
    inspectWebsite: async () => ({
      inspected: true,
      metadata: { title: "Creztio Cafe Kochi", description: "Best specialty coffee in Kochi" },
      candidates: [
        {
          platform: "instagram",
          username: "creztiocafe",
          profile_url: "https://www.instagram.com/creztiocafe/",
          discovery_method: "website",
          source_url: "https://creztiocafe.com",
          title: "Creztio Cafe Kochi",
          snippet: "Best specialty coffee in Kochi",
        },
      ],
    }),
    searchPlatformProfiles: async () => ({ candidates: [], errors: [], blocked: false }),
  });

  assert.equal(res.profiles.length, 1);
  assert.equal(res.profiles[0].platform, "instagram");
  assert.equal(res.profiles[0].verification_status, "Verified");
  assert.ok(res.profiles[0].confidence_score >= 85);
});

test("2. Business with website but no social links -> falls back to search discovery", async () => {
  const biz = {
    business_id: "biz_2",
    business_name: "Malabar Spice House",
    category: "Restaurant",
    location: "Calicut, Kerala",
    city: "Calicut",
    website_url: "https://malabarspice.example",
  };

  const res = await discoverBusinessSocials(biz, {
    withPage: async (_t, fn) => fn({}),
    inspectWebsite: async () => ({ inspected: true, candidates: [], metadata: {} }),
    searchPlatformProfiles: async () => ({
      candidates: [
        {
          platform: "facebook",
          username: "MalabarSpiceHouseCalicut",
          profile_url: "https://www.facebook.com/MalabarSpiceHouseCalicut/",
          discovery_method: "search",
          title: "Malabar Spice House - Calicut Restaurant",
          snippet: "Authentic restaurant in Calicut. Website: malabarspice.example",
        },
      ],
      errors: [],
      blocked: false,
    }),
  });

  assert.equal(res.profiles.length, 1);
  assert.equal(res.profiles[0].platform, "facebook");
  assert.equal(res.profiles[0].verification_status, "Verified");
});

test("3. Business without a website -> discovers via search", async () => {
  const biz = {
    business_id: "biz_3",
    business_name: "Green Leaf Dental",
    category: "Dental Clinic",
    location: "Thrissur, Kerala",
    city: "Thrissur",
    website_url: "",
  };

  const res = await discoverBusinessSocials(biz, {
    withPage: async (_t, fn) => fn({}),
    searchPlatformProfiles: async () => ({
      candidates: [
        {
          platform: "instagram",
          username: "greenleafdental",
          profile_url: "https://www.instagram.com/greenleafdental/",
          discovery_method: "search",
          title: "Green Leaf Dental (@greenleafdental)",
          snippet: "Dental Clinic in Thrissur, Kerala",
        },
      ],
      errors: [],
      blocked: false,
    }),
  });

  assert.equal(res.profiles.length, 1);
  assert.equal(res.business_id, "biz_3");
  assert.ok(res.profiles[0].confidence_score >= 60);
});

test("4. Business with multiple social media profiles", async () => {
  const biz = {
    business_id: "biz_4",
    business_name: "Apex Fitness",
    category: "Gym",
    location: "Bengaluru",
    city: "Bengaluru",
    website_url: "https://apexfitness.in",
  };

  const res = await discoverBusinessSocials(biz, {
    withPage: async (_t, fn) => fn({}),
    inspectWebsite: async () => ({
      inspected: true,
      metadata: { title: "Apex Fitness Bengaluru", description: "Gym" },
      candidates: [
        {
          platform: "instagram",
          username: "apexfitnessblr",
          profile_url: "https://www.instagram.com/apexfitnessblr/",
          discovery_method: "website",
          source_url: "https://apexfitness.in",
          title: "Apex Fitness Bengaluru",
        },
        {
          platform: "youtube",
          username: "@apexfitnessblr",
          profile_url: "https://www.youtube.com/@apexfitnessblr",
          discovery_method: "website",
          source_url: "https://apexfitness.in",
          title: "Apex Fitness Bengaluru",
        },
      ],
    }),
    searchPlatformProfiles: async () => ({ candidates: [], errors: [], blocked: false }),
  });

  assert.equal(res.profiles.length, 2);
  const platforms = res.profiles.map((p) => p.platform).sort();
  assert.deepEqual(platforms, ["instagram", "youtube"]);
});

test("5. Similar business names in different locations -> different location is not auto-verified", () => {
  const biz = {
    business_id: "biz_5",
    business_name: "Royal Bakery",
    category: "Bakery",
    location: "Kochi, Kerala",
    city: "Kochi",
    website_url: "",
  };

  const wrongLocation = scoreProfileCandidate(biz, {
    platform: "instagram",
    username: "royalbakery",
    profile_url: "https://www.instagram.com/royalbakery/",
    discovery_method: "search",
    title: "Royal Bakery",
    snippet: "Best cakes in Jaipur, Rajasthan",
  });

  assert.equal(wrongLocation.verification_status, "Needs Review");
  assert.ok(wrongLocation.confidence_score < 85);
});

test("6. Business with no discoverable social profiles -> returns empty profiles cleanly", async () => {
  const biz = {
    business_id: "biz_6",
    business_name: "Unknown Corner Shop",
    category: "Store",
    location: "Munnar",
  };

  const res = await discoverBusinessSocials(biz, {
    withPage: async (_t, fn) => fn({}),
    searchPlatformProfiles: async () => ({ candidates: [], errors: [], blocked: false }),
  });
  assert.deepEqual(res.profiles, []);
});

test("7. Search provider unavailable -> preserves partial website results and records warning", async () => {
  const biz = {
    business_id: "biz_7",
    business_name: "Oceanic Tours",
    category: "Travel Agency",
    location: "Goa",
    website_url: "https://oceanictours.example",
  };

  const res = await discoverBusinessSocials(biz, {
    withPage: async (_t, fn) => fn({}),
    inspectWebsite: async () => ({
      inspected: true,
      metadata: { title: "Oceanic Tours Goa" },
      candidates: [
        {
          platform: "linkedin",
          username: "oceanic-tours",
          profile_url: "https://www.linkedin.com/company/oceanic-tours/",
          discovery_method: "website",
          source_url: "https://oceanictours.example",
          title: "Oceanic Tours Goa",
        },
      ],
    }),
    searchPlatformProfiles: async () => ({
      candidates: [],
      errors: [{ platform: "instagram", message: "Search provider rate-limited" }],
      blocked: true,
    }),
  });

  assert.equal(res.profiles.length, 1);
  assert.equal(res.profiles[0].platform, "linkedin");
  assert.ok(res.warnings.some((w) => w.includes("rate-limited")));
});

test("8. Browser timeout -> website failure does not crash discovery", async () => {
  const biz = {
    business_id: "biz_8",
    business_name: "Slow Site Studio",
    category: "Design",
    location: "Pune",
    website_url: "https://slowsite.example",
  };

  const res = await discoverBusinessSocials(biz, {
    withPage: async (_t, fn) => fn({}),
    inspectWebsite: async () => ({ inspected: false, reason: "Navigation timeout 15000ms exceeded", candidates: [], metadata: {} }),
    searchPlatformProfiles: async () => ({ candidates: [], errors: [], blocked: false }),
  });

  assert.equal(res.profiles.length, 0);
  assert.ok(res.warnings.some((w) => w.includes("timeout")));
});

test("9. Duplicate discovery request -> deduplicated in queue", async () => {
  let runs = 0;
  const queue = createDiscoveryQueue({
    maxConcurrent: 1,
    processor: async (biz) => {
      runs += 1;
      await new Promise((r) => setTimeout(r, 30));
      return { business_id: biz.business_id, business_name: biz.business_name, profiles: [], warnings: [] };
    },
  });

  const biz = { business_id: "biz_9", business_name: "Dup Test" };
  const first = queue.enqueue(biz);
  const second = queue.enqueue(biz);
  assert.equal(first.deduplicated, false);
  assert.equal(second.deduplicated, true);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(runs, 1);
});

test("10. Invalid profile URLs & SSRF private IP validation", async () => {
  assert.equal(extractSocialProfile("https://www.facebook.com/sharer.php?u=https://a.com"), null);
  assert.equal(extractSocialProfile("https://twitter.com/intent/tweet?text=hi"), null);
  assert.equal(extractSocialProfile("https://www.instagram.com/p/ABC123/"), null);
  assert.equal(extractUniqueProfiles([
    "https://instagram.com/myshop/",
    "https://www.instagram.com/myshop",
  ]).length, 1);

  assert.equal((await validatePublicUrl("http://127.0.0.1:8080", { resolveDns: false })).ok, false);
  assert.equal((await validatePublicUrl("http://192.168.1.10", { resolveDns: false })).ok, false);
  assert.equal((await validatePublicUrl("http://localhost:3000", { resolveDns: false })).ok, false);
  assert.equal((await validatePublicUrl("https://example.com", { resolveDns: false })).ok, true);
});

test("11. Low-confidence profile match -> never auto-verified", () => {
  const biz = {
    business_id: "biz_11",
    business_name: "Sunrise Motors",
    category: "Auto Repair",
    location: "Chennai",
  };
  const low = scoreProfileCandidate(biz, {
    platform: "twitter",
    username: "sunrisemotors",
    profile_url: "https://x.com/sunrisemotors",
    discovery_method: "search",
    title: "Sunrise Motors",
    snippet: "Official updates",
  });

  // Even with exact handle match, lacks location/domain/contact corroboration -> capped below 85
  assert.equal(low.verification_status, "Needs Review");
  assert.ok(low.confidence_score < 85);
});

test("12. Multiple businesses processed in a batch + authenticated API endpoints", async () => {
  const { app } = createApp({
    config: {
      port: 0,
      workerApiSecret: "test-secret-123",
      googleSheetsId: "",
      googleServiceAccountJson: "",
      allowedOrigins: [],
      maxConcurrentJobs: 2,
      discoveryTimeoutMs: 10_000,
      rateLimitPerMin: 100,
    },
    sheets: noopSheets(),
    processor: async (biz) => ({
      business_id: biz.business_id,
      business_name: biz.business_name,
      profiles: [{
        platform: "instagram",
        profile_url: `https://www.instagram.com/${biz.business_id}/`,
        username: biz.business_id,
        confidence_score: 90,
        verification_status: "Verified",
        discovery_method: "website",
      }],
      warnings: [],
    }),
  });

  const server = app.listen(0);
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const unauth = await fetch(`${base}/api/social-discovery/bulk`, { method: "POST" });
    assert.equal(unauth.status, 401);

    const bulkRes = await fetch(`${base}/api/social-discovery/bulk`, {
      method: "POST",
      headers: {
        Authorization: "Bearer test-secret-123",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        businesses: [
          { business_id: "b1", business_name: "Alpha" },
          { business_id: "b2", business_name: "Beta" },
        ],
      }),
    });
    assert.equal(bulkRes.status, 202);
    const bulkJson = await bulkRes.json();
    assert.equal(bulkJson.ok, true);
    assert.equal(bulkJson.data.accepted.length, 2);

    await new Promise((r) => setTimeout(r, 80));

    const taskId = bulkJson.data.accepted[0].task_id;
    const statusRes = await fetch(`${base}/api/social-discovery/status/${taskId}`, {
      headers: { Authorization: "Bearer test-secret-123" },
    });
    const statusJson = await statusRes.json();
    assert.equal(statusJson.data.task.task_status, "Completed");

    const resultsRes = await fetch(`${base}/api/social-discovery/results/b1`, {
      headers: { Authorization: "Bearer test-secret-123" },
    });
    const resultsJson = await resultsRes.json();
    assert.equal(resultsJson.data.profiles.length, 1);
    assert.equal(resultsJson.data.profiles[0].verification_status, "Verified");
  } finally {
    server.close();
  }
});
