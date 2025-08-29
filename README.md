# RYM to Discogs Importer

A script to automatically import your vinyl collection from Rate Your Music (RYM) to Discogs.

## Prerequisites
- RYM export CSV file
- Discogs API token

## What it does

This script reads your RYM export CSV file and:
1. Searches for each album on Discogs using their API
2. Matches albums by artist, title, and year
3. Adds found albums to your collection
4. Provides a detailed summary of the import process

## Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure the script:**
   - Set your Discogs `USERNAME` and `TOKEN` variables at the top

4. **Prepare your RYM export:**
   - Save your RYM export as `rym_export.csv` in the project root

## Usage

Run the import:
```bash
node index.js
```
## Notes

- Only albums marked as "owned" (`Ownership === "o"`) are processed
- Albums are added to your Discogs default collection folder
