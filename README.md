# Spare Parts WhatsApp Bot (No n8n)

This is a WhatsApp-style chat bot for spare parts lookup.

## What it does
- User sends `12456` → bot replies full details for PartNo 12456
- User sends `sensor` → bot replies top 5 matches
- User sends `STI-17 sensor` → machine + keyword filter
- User sends `help` → commands

## Requirements
- Node.js 18+
- Meta WhatsApp Cloud API (Phone Number ID + Permanent Access Token)
- Google Sheet as database (recommended)

## Google Sheet format
Create a sheet tab named **Parts** with headers in row 1:

`PartNo | Description | Machine | Material | Price | Stock | Location`

Share the Sheet with your Google **Service Account** email as **Viewer**.

## Setup
1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy env:
   ```bash
   cp .env.example .env
   ```

3. Fill `.env` values.

4. Run:
   ```bash
   npm start
   ```

## Webhook
Your webhook endpoints:
- Verify (GET): `/webhook`
- Receive (POST): `/webhook`

Put your server public URL in Meta webhook settings:
`https://YOUR_DOMAIN/webhook`

## Hosting
Works on Render / Railway / VPS / local (with public tunnel).

## Notes
- WhatsApp replies generally work when user messages first (24h window).
- Outside the window, WhatsApp requires approved templates.
