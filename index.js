import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import csv from "csv-parser";
import https from "https";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Configuration
const USERNAME = ""; // Your Discogs username
const TOKEN = ""; // Your Discogs token
const BASE_URL = "https://api.discogs.com";
const DELAY_BETWEEN_REQUESTS = 1500; // 1.5 seconds

// Global state for rate limiting
let lastRequestTime = 0;

async function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function makeRequest(url, options = {}) {
  // Rate limiting
  const now = Date.now();
  const timeSinceLastRequest = now - lastRequestTime;
  if (timeSinceLastRequest < DELAY_BETWEEN_REQUESTS) {
    const waitTime = DELAY_BETWEEN_REQUESTS - timeSinceLastRequest;
    await delay(waitTime);
  }

  lastRequestTime = Date.now();

  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const headers = {
      Authorization: `Discogs token=${TOKEN}`,
      "User-Agent": "RYMToDiscogs/1.0",
      ...options.headers,
    };

    const requestOptions = {
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      method: options.method || "GET",
      headers: headers,
    };

    if (options.body) {
      requestOptions.headers["Content-Type"] = "application/json";
    }

    const req = https.request(requestOptions, (res) => {
      let data = "";

      res.on("data", (chunk) => {
        data += chunk;
      });

      res.on("end", () => {
        try {
          const jsonData = JSON.parse(data);
          resolve({ status: res.statusCode, data: jsonData });
        } catch (error) {
          resolve({ status: res.statusCode, data: data });
        }
      });
    });

    req.on("error", (error) => {
      reject(error);
    });

    if (options.body) {
      req.write(JSON.stringify(options.body));
    }

    req.end();
  });
}

async function searchRelease(artist, title, year) {
  const cleanArtist = artist.replace(/[^\w\s]/g, " ").trim();
  const cleanTitle = title.replace(/[^\w\s]/g, " ").trim();

  const searchQueries = [
    `${cleanArtist} ${cleanTitle} ${year}`,
    `${cleanArtist} ${cleanTitle}`,
    `${cleanTitle} ${cleanArtist} ${year}`,
    `${cleanTitle} ${cleanArtist}`,
  ];

  for (const query of searchQueries) {
    const params = new URLSearchParams({
      q: query,
      type: "release",
      format: "vinyl",
    });

    const url = `${BASE_URL}/database/search?${params.toString()}`;

    try {
      const response = await makeRequest(url, {
        headers: {
          Accept: "application/vnd.discogs.v2.plaintext+json",
        },
      });

      if (response.status === 429) {
        console.log(`  ⏳ Rate limited, waiting 60 seconds...`);
        await delay(60000);
        continue;
      }

      if (response.status !== 200) {
        console.log(`  ❌ HTTP Error: ${response.status}`);
        continue;
      }

      const data = response.data;

      if (data.results && data.results.length > 0) {
        const bestMatch = data.results.find((result) => {
          const resultArtist = result.artist || "";
          const resultTitle = result.title || "";

          const artistMatch =
            resultArtist.toLowerCase().includes(cleanArtist.toLowerCase()) ||
            cleanArtist.toLowerCase().includes(resultArtist.toLowerCase());

          const titleMatch =
            resultTitle.toLowerCase().includes(cleanTitle.toLowerCase()) ||
            cleanTitle.toLowerCase().includes(resultTitle.toLowerCase());

          return artistMatch && titleMatch;
        });

        if (bestMatch) {
          console.log(`  ✅ Found: ${bestMatch.title} (ID: ${bestMatch.id})`);
          return bestMatch;
        }
      }
    } catch (error) {
      console.error(`Error searching for "${query}":`, error.message);
      continue;
    }
  }

  console.log(`Not found on Discogs`);
  return null;
}

async function addToCollection(releaseId, notes = "") {
  const url = `${BASE_URL}/users/${USERNAME}/collection/folders/1/releases/${releaseId}`;

  try {
    const response = await makeRequest(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: { notes },
    });

    if (response.status === 429) {
      console.log(`⏳ Rate limited, waiting 60 seconds...`);
      await delay(60000);
      return addToCollection(releaseId, notes); // Retry
    }

    if (response.status !== 201) {
      console.log(
        `Error adding release ${releaseId} to collection: HTTP ${response.status}`
      );
      return null;
    }

    console.log(`✅ Added to collection`);
    return response.data;
  } catch (error) {
    console.error(
      `Error adding release ${releaseId} to collection:`,
      error.message
    );
    return null;
  }
}

async function readCSVFile(filePath) {
  console.log("Step 1: Reading CSV file...");

  const releases = [];
  await new Promise((resolve) => {
    fs.createReadStream(filePath)
      .pipe(csv())
      .on("data", (row) => {
        if (row.Ownership === "o") {
          const artist =
            row["First Name"] && row["Last Name"]
              ? `${row["First Name"]} ${row["Last Name"]}`.trim()
              : row["Last Name"] || "";

          const title = row.Title || "";
          const year = row.Release_Date || "";

          // Strip strange characters from all fields
          const cleanArtist = artist.replace(/[^\w\s\-'&.]/g, " ").replace(/\s+/g, " ").trim();
          const cleanTitle = title.replace(/[^\w\s\-&.]/g, " ").replace(/\s+/g, " ").trim();
          const cleanYear = year.replace(/[^\d]/g, "");

          releases.push({ artist: cleanArtist, title: cleanTitle, year: cleanYear });
        }
      })
      .on("end", resolve);
  });

  console.log(`✅ Found ${releases.length} releases to process\n`);
  return releases;
}

async function searchAllReleases(releases) {
  console.log("Step 2: Searching for releases on Discogs...");

  const foundReleases = [];
  const results = {
    processed: releases.length,
    found: 0,
    added: 0,
    failed: 0,
    errors: [],
  };

  for (let i = 0; i < releases.length; i++) {
    const { artist, title, year } = releases[i];
    console.log(
      `[${i + 1}/${releases.length}] Searching: ${artist} - ${title} (${year})`
    );

    const release = await searchRelease(artist, title, year);

    if (release) {
      results.found++;
      foundReleases.push({
        artist,
        title,
        year,
        release,
      });
    } else {
      results.failed++;
      results.errors.push(`${artist} - ${title}: Not found on Discogs`);
    }

    console.log(""); // Empty line for readability
  }

  return { foundReleases, results };
}

async function addAllToCollection(foundReleases, results) {
  console.log(`\nStep 3: Adding ${foundReleases.length} releases to collection...`);

  for (let i = 0; i < foundReleases.length; i++) {
    const { artist, title, year, release } = foundReleases[i];
    console.log(
      `[${i + 1}/${foundReleases.length}] Adding: ${artist} - ${title} (${year})`
    );

    const added = await addToCollection(release.id, `Imported from RYM`);

    if (added) {
      results.added++;
    } else {
      results.failed++;
      results.errors.push(
        `${artist} - ${title}: Failed to add to collection`
      );
    }

    console.log(""); // Empty line for readability
  }

  return results;
}

function printSummary(results) {
  console.log("\n IMPORT SUMMARY");
  console.log("================");
  console.log(`Processed: ${results.processed}`);
  console.log(`Found on Discogs: ${results.found}`);
  console.log(`Added to collection: ${results.added}`);
  console.log(`Failed: ${results.failed}`);

  if (results.errors.length > 0) {
    console.log("\n Errors:");
    results.errors.forEach((error) => console.log(`  - ${error}`));
  }
}

// Main execution - clear and sequential
async function main() {
  console.log("🚀 Starting RYM to Discogs import...\n");

  // Step 1: Read the CSV file
  const releases = await readCSVFile(resolve(__dirname, "./rym_export.csv"));

  // Step 2: Search for all releases on Discogs
  const { foundReleases, results } = await searchAllReleases(releases);

  // Step 3: Add found releases to collection
  // const finalResults = await addAllToCollection(foundReleases, results);

  // Step 4: Print summary
  printSummary(finalResults);

  console.log("\n🎉 Import completed!");
  return finalResults;
}

// Run the script
main().catch(console.error);
