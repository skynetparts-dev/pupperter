# ILSmart RFQ Form Filler API

Express.js backend service that automates filling RFQ (Request for Quote) forms on ILSmart's Fast Quote platform using Puppeteer browser automation.

## Features

- Fills part quote details (quantity, price, lead time, comments, etc.)
- Captures full-page screenshots before and after form cancellation
- Supports multiple parts in a single request
- Configurable Chrome path for different environments

## Prerequisites

- Node.js >= 18.0.0
- Chrome/Chromium browser (installed via Puppeteer)

## Installation

```bash
# Install dependencies
npm install

# Start the server
npm start

# Or for development with auto-reload
npm run dev
```

## Configuration

Set environment variables to customize behavior:

| Variable | Description | Default |
|----------|-------------|---------|
| `PORT` | Server port | `3000` |
| `CHROME_PATH` | Path to Chrome executable | Auto-detected |

## API Endpoints

### Health Check

```
GET /health
```

Returns server status and version.

**Response:**
```json
{
  "status": "ok",
  "timestamp": "2024-01-14T12:00:00.000Z",
  "version": "1.0.0"
}
```

### Fill RFQ Form

```
POST /api/fill-rfq
```

Fills an ILSmart RFQ form with the provided data and captures screenshots.

**Request Body:**

```json
{
  "url": "https://quote.ilsmart.com/Authenticate?YOUR-TOKEN",
  "data": {
    "requested_parts": [
      {
        "part_number": "66087",
        "quantity": "5",
        "price": "1500.00",
        "price_type": "Outright",
        "lead_time": "10 days",
        "min_qty": "1",
        "uom": "EA",
        "traceability": "",
        "comments": "In stock, ready to ship"
      }
    ],
    "supplier_comments": "For best availability, visit our website",
    "quote_prepared_by": "John Doe"
  },
  "keepOpen": false
}
```

**Request Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `url` | string | Yes | ILSmart Fast Quote URL |
| `data` | object | Yes | Form data to fill |
| `keepOpen` | boolean | No | Keep browser open after completion (default: false) |

**Part Fields:**

| Field | Description |
|-------|-------------|
| `part_number` | Part number (for reference only) |
| `quantity` | Quantity available |
| `price` | Unit price |
| `price_type` | "Outright" or "Exchange" |
| `lead_time` | Delivery lead time |
| `min_qty` | Minimum order quantity |
| `uom` | Unit of measure |
| `traceability` | Traceability information |
| `comments` | Additional comments |

**Response:**

```json
{
  "success": true,
  "message": "Form filled and cancelled successfully",
  "screenshots": {
    "filled": "/path/to/screenshots/rfq-filled-1234567890.png",
    "cancelled": "/path/to/screenshots/rfq-cancelled-1234567890.png"
  }
}
```

## Example Usage

### Using cURL

```bash
curl -X POST http://localhost:3000/api/fill-rfq \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://quote.ilsmart.com/Authenticate?S1SL-22PH-8OY8",
    "data": {
      "requested_parts": [
        {
          "part_number": "66087",
          "quantity": "5",
          "price": "1500.00",
          "price_type": "Outright",
          "lead_time": "10 days",
          "min_qty": "1",
          "comments": "In stock"
        }
      ],
      "supplier_comments": "Contact us for bulk pricing",
      "quote_prepared_by": "Sales Team"
    }
  }'
```

### Using JavaScript/Node.js

```javascript
const response = await fetch('http://localhost:3000/api/fill-rfq', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    url: 'https://quote.ilsmart.com/Authenticate?YOUR-TOKEN',
    data: {
      requested_parts: [
        {
          part_number: '66087',
          quantity: '5',
          price: '1500.00',
          price_type: 'Outright',
          lead_time: '10 days'
        }
      ],
      quote_prepared_by: 'Sales Team'
    }
  })
});

const result = await response.json();
console.log(result);
```

## Project Structure

```
ilsmart-rfq-form-filler/
├── server.js          # Main application file
├── package.json       # Dependencies and scripts
├── .gitignore         # Git ignore rules
├── README.md          # Documentation
└── screenshots/       # Generated screenshots (created at runtime)
```

## Troubleshooting

### Chrome Path Issues

If you get a Chrome not found error, set the `CHROME_PATH` environment variable:

```bash
# Find your Chrome path
npx puppeteer browsers list

# Set the path
export CHROME_PATH="/path/to/chrome"
npm start
```

### Form Fields Not Filling

The form field selectors are specific to ILSmart's Fast Quote platform. If the form structure changes, you may need to update the field IDs in `server.js`.

## License

MIT
# pupperter
# pupperter
