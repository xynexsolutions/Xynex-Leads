const express = require("express");
const axios = require("axios");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json());

const GOOGLE_API_KEY = process.env.GOOGLE_API_KEY;

// ─── Niche Keywords for HomeCare Searches ────────────────────────────────────
const NICHE_KEYWORDS = {
  "home care agency": "home care agency",
  "senior care services": "senior care services",
  "in-home care": "in-home care provider",
  "assisted living": "assisted living facility",
  "memory care": "memory care facility",
  "companion care": "companion care service",
  "personal care aide": "personal care aide",
  "hospice care": "hospice care",
  "skilled nursing care": "skilled nursing care",
  "adult day care": "adult day care center",
};

// ─── Helper: Audit Score Logic ────────────────────────────────────────────────
function calcOpportunityScore(place) {
  let score = 100;
  const issues = [];

  // No website → huge opportunity
  if (!place.website) {
    score -= 30;
    issues.push({ icon: "ti-world-off", label: "No website at all" });
  }

  // Low or no ratings
  if (!place.rating) {
    score -= 15;
    issues.push({ icon: "ti-star-off", label: "No Google reviews" });
  } else if (place.rating < 4.0) {
    score -= 10;
    issues.push({ icon: "ti-star-half", label: `Low rating (${place.rating}★)` });
  }

  // Few reviews
  const reviewCount = place.user_ratings_total || 0;
  if (reviewCount === 0) {
    score -= 10;
    issues.push({ icon: "ti-message-off", label: "Zero reviews" });
  } else if (reviewCount < 10) {
    score -= 5;
    issues.push({ icon: "ti-message-2", label: `Only ${reviewCount} reviews` });
  }

  // No phone
  if (!place.formatted_phone_number) {
    score -= 5;
    issues.push({ icon: "ti-phone-off", label: "No phone number listed" });
  }

  // Not permanently open / missing hours
  if (!place.opening_hours) {
    score -= 5;
    issues.push({ icon: "ti-clock-off", label: "No business hours listed" });
  }

  // Missing photos
  if (!place.photos || place.photos.length < 3) {
    score -= 5;
    issues.push({ icon: "ti-photo-off", label: "Few or no photos" });
  }

  // Clamp score to 0–100
  score = Math.max(0, Math.min(100, score));

  return { score, issues };
}

// ─── Route: Search Leads ──────────────────────────────────────────────────────
app.get("/api/leads", async (req, res) => {
  const { niche, city, minScore = 0 } = req.query;

  if (!niche || !city) {
    return res.status(400).json({ error: "niche and city are required" });
  }

  if (!GOOGLE_API_KEY) {
    return res.status(500).json({ error: "GOOGLE_API_KEY not set on server" });
  }

  const keyword = NICHE_KEYWORDS[niche] || niche;
  const query = `${keyword} in ${city}`;

  try {
    // Step 1: Text Search to get place list
    const searchRes = await axios.get(
      "https://maps.googleapis.com/maps/api/place/textsearch/json",
      {
        params: {
          query,
          key: GOOGLE_API_KEY,
          type: "health",
        },
      }
    );

    const places = searchRes.data.results || [];

    // Step 2: Get details for each place (up to 20)
    const detailPromises = places.slice(0, 20).map((p) =>
      axios
        .get("https://maps.googleapis.com/maps/api/place/details/json", {
          params: {
            place_id: p.place_id,
            fields:
              "name,website,rating,user_ratings_total,formatted_phone_number,formatted_address,opening_hours,photos,url,business_status",
            key: GOOGLE_API_KEY,
          },
        })
        .then((r) => r.data.result)
        .catch(() => null)
    );

    const details = (await Promise.all(detailPromises)).filter(Boolean);

    // Step 3: Score each lead
    const leads = details
      .map((place) => {
        const { score, issues } = calcOpportunityScore(place);
        return {
          id: place.place_id || Math.random().toString(36).slice(2),
          name: place.name,
          website: place.website || null,
          phone: place.formatted_phone_number || null,
          address: place.formatted_address || null,
          rating: place.rating || null,
          reviewCount: place.user_ratings_total || 0,
          hasHours: !!place.opening_hours,
          photoCount: place.photos ? place.photos.length : 0,
          googleUrl: place.url || null,
          businessStatus: place.business_status || "OPERATIONAL",
          score,
          issues,
          issueCount: issues.length,
          niche,
          city,
        };
      })
      .filter((l) => l.score >= parseInt(minScore))
      .sort((a, b) => b.score - a.score);

    res.json({ leads, total: leads.length, query });
  } catch (err) {
    console.error("Google API error:", err.message);
    res.status(500).json({ error: "Failed to fetch from Google Places API", detail: err.message });
  }
});

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get("/", (req, res) => {
  res.json({ status: "Xynex Lead Tool API running", version: "1.0.0" });
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`Xynex backend running on port ${PORT}`));