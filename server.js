/**
 * ILSmart RFQ Form Filler API
 *
 * Express.js backend service that automates filling RFQ (Request for Quote) forms
 * on ILSmart's Fast Quote platform using Puppeteer browser automation.
 *
 * Features:
 * - Fills part details (quantity, price, lead time, comments, etc.)
 * - Captures full-page screenshots before and after form cancellation
 * - Supports multiple parts in a single request
 *
 * @author Your Name
 * @version 1.0.0
 */

const express = require('express');
const cors = require('cors');
const puppeteer = require('puppeteer');
const path = require('path');
const fs = require('fs');

// =============================================================================
// CONFIGURATION
// =============================================================================

const app = express();
const PORT = process.env.PORT || 3000;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

/** Environment detection */
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

/**
 * Chrome executable path
 * - Leave undefined to use Puppeteer's bundled Chrome (recommended for cloud)
 * - Can override via CHROME_PATH env var if needed
 * - On macOS, defaults to system Chrome for better compatibility
 */
const CHROME_PATH = process.env.CHROME_PATH ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);

/**
 * Headless mode configuration
 * - Development: false (browser window opens for visual debugging)
 * - Production: true (headless, no window - required for cloud/server environments)
 */
const HEADLESS = IS_PRODUCTION;

/** Directory to store screenshots */
const SCREENSHOTS_DIR = path.join(__dirname, 'screenshots');

/** Default timeout for page operations (in milliseconds) */
const DEFAULT_TIMEOUT = 60000;

/** Viewport dimensions for screenshots */
const VIEWPORT = { width: 1920, height: 1080 };

// =============================================================================
// SUPABASE HELPERS
// =============================================================================

async function updateIlsFormStatus(rfqId, status) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.log('[WARN] Supabase env not set; skipping ILS status update');
    return;
  }
  if (!rfqId) {
    console.log('[WARN] Missing RFQ ID; skipping ILS status update');
    return;
  }

 const url = `${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/rfqs?id=eq.${rfqId}`;

  try {
    const resp = await fetch(url, {
      method: 'PATCH',
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal'
      },
      body: JSON.stringify({ ils_form_status: status })
    });

    if (!resp.ok) {
      const body = await resp.text();
      console.log(`[WARN] Supabase update failed: status=${resp.status} body=${body}`);
    } else {
      console.log(`[INFO] Updated ils_form_status=${status} for RFQ ${rfqId}`);
    }
  } catch (error) {
    console.log(`[WARN] Supabase update error: ${error.message}`);
  }
}

// =============================================================================
// MIDDLEWARE SETUP
// =============================================================================

app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Ensure screenshots directory exists on startup
if (!fs.existsSync(SCREENSHOTS_DIR)) {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

/**
 * Fills nth repeater input by matching ID suffix (useful for ASP.NET-generated IDs)
 * @param {Page} page
 * @param {string} suffix - Ending portion of the ID (e.g., 'txtOHTagDate1')
 * @param {number} index - Zero-based row index
 * @param {string|number} value - Value to fill
 * @param {object} [options]
 * @param {boolean} [options.removeReadonly=false] - Remove readonly attribute before typing
 */
async function fillRepeaterFieldBySuffix(page, suffix, index, value, options = {}) {
  if (value === undefined || value === null) return;

  const stringValue = String(value);
  if (stringValue.length === 0) return;

  try {
    await page.waitForFunction(({ suffix, index }) => {
      const inputs = Array.from(document.querySelectorAll('input'))
        .filter((el) => el.id && el.id.endsWith(suffix));
      return Boolean(inputs[index]);
    }, { timeout: DEFAULT_TIMEOUT }, { suffix, index });

    await page.evaluate(({ suffix, index, value, removeReadonly }) => {
      const inputs = Array.from(document.querySelectorAll('input'))
        .filter((el) => el.id && el.id.endsWith(suffix));
      const target = inputs[index];

      if (!target) {
        throw new Error(`Unable to find element with suffix ${suffix} at index ${index}`);
      }

      if (removeReadonly) {
        target.removeAttribute('readonly');
      }

      target.value = '';
      target.value = value;
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
    }, {
      suffix,
      index,
      value: stringValue,
      removeReadonly: Boolean(options.removeReadonly)
    });

    console.log(`  - Filled suffix ${suffix}[${index}] = "${stringValue}"`);
  } catch (error) {
    console.log(`  - Skipped suffix ${suffix}[${index}]: ${error.message}`);
  }
}

// =============================================================================
// UTILITY FUNCTIONS
// =============================================================================

/**
 * Creates a promise that resolves after specified milliseconds
 * @param {number} ms - Milliseconds to wait
 * @returns {Promise<void>}
 */
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Generates a timestamped filename for screenshots
 * @param {string} prefix - Filename prefix (e.g., 'rfq-filled')
 * @returns {string} Full path to screenshot file
 */
const getScreenshotPath = (prefix) => {
  const timestamp = Date.now();
  return path.join(SCREENSHOTS_DIR, `${prefix}-${timestamp}.png`);
};

/**
 * Normalizes tag date values to MON-DD-YYYY (e.g., JAN-15-2024)
 * Falls back to uppercase source if parsing fails
 * @param {string} value - User-provided tag date
 * @returns {string|undefined}
 */
function formatTagDate(value) {
  if (value === undefined || value === null) return undefined;

  const trimmed = String(value).trim();
  if (!trimmed) return undefined;

  const upper = trimmed.toUpperCase();
  const expectedPattern = /^[A-Z]{3}-\d{2}-\d{4}$/;
  if (expectedPattern.test(upper)) {
    return upper;
  }

  const parsedDate = new Date(trimmed);
  if (Number.isNaN(parsedDate.getTime())) {
    return upper;
  }

  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const month = MONTHS[parsedDate.getUTCMonth()];
  const day = String(parsedDate.getUTCDate()).padStart(2, '0');
  const year = parsedDate.getUTCFullYear();
  return `${month}-${day}-${year}`;
}

// =============================================================================
// API ENDPOINTS
// =============================================================================

/**
 * Health Check Endpoint
 * GET /health
 *
 * Returns server status and current timestamp
 */
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: '1.0.0'
  });
});

/**
 * Fill RFQ Form Endpoint
 * POST /api/fill-rfq
 *
 * Automates filling an ILSmart RFQ form with provided part data,
 * captures screenshots, and cancels the form submission.
 *
 * @body {object} rfq_details - RFQ details with quote_submission_url
 * @body {object} quote_details - Quote details with items, supplier_comments, quote_prepared_by
 * @body {object} quote_details.items[] - Array of items with part_no, qty_available, traceability, uom, price_usd, price_type, lead_time, tag_date, no_quote
 * @body {boolean} [keepOpen=false] - Keep browser open after completion (for debugging)
 *
 * @returns {object} Response with success status and screenshot paths
 */
app.post('/api/fill-rfq', async (req, res) => {
  const { rfq_details, quote_details, keepOpen = false } = req.body;
  const rfqId = req.header('X-RFQ-ID');

  // Validate required parameters
  if (!rfq_details?.quote_submission_url) {
    return res.status(400).json({
      success: false,
      error: 'rfq_details.quote_submission_url is required'
    });
  }

  if (!quote_details) {
    return res.status(400).json({
      success: false,
      error: 'quote_details is required'
    });
  }

  const url = rfq_details.quote_submission_url;

  let browser = null;

  try {
    console.log(`[INFO] Starting form fill for: ${url}`);

    // Launch browser with optimized settings
    browser = await launchBrowser();
    let page = await setupPage(browser);

    // Navigate to the form URL with retry logic
    console.log('[INFO] Navigating to URL...');
    let navigationSuccess = false;
    let lastError = null;

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        // First, try to establish connection with a simple load
        const response = await page.goto(url, {
          waitUntil: 'load',
          timeout: DEFAULT_TIMEOUT
        });

        if (response) {
          console.log(`[INFO] Response status: ${response.status()}`);
        }

        // Then wait for network to settle
        await page.waitForNetworkIdle({ timeout: 30000 }).catch(() => {
          console.log('[WARN] Network idle timeout, continuing anyway');
        });

        navigationSuccess = true;
        break;
      } catch (navError) {
        lastError = navError;
        console.log(`[WARN] Navigation attempt ${attempt} failed: ${navError.message}`);
        if (attempt < 3) {
          // Close and reopen page for fresh connection
          await page.close().catch(() => {});
          page = await setupPage(browser);
          await delay(3000);
        }
      }
    }

    if (!navigationSuccess) {
      throw new Error(`Failed to navigate after 3 attempts: ${lastError?.message}`);
    }

    // Wait for page to fully render
    await delay(2000);
    console.log('[INFO] Page loaded successfully');

    // Fill the form with provided data
    console.log('[INFO] Starting form fill...');
    await fillRfqForm(page, quote_details);

    // Capture screenshot after filling
    await page.evaluate(() => window.scrollTo(0, 0));
    await delay(500);

    const filledScreenshot = getScreenshotPath('rfq-filled');
    await page.screenshot({
      path: filledScreenshot,
      fullPage: true,
      captureBeyondViewport: true
    });
    console.log(`[INFO] Filled screenshot saved: ${filledScreenshot}`);

    // Cancel the form submission
    await cancelFormSubmission(page);

    // Capture screenshot after cancellation
    await page.evaluate(() => window.scrollTo(0, 0));
    await delay(500);

    const cancelledScreenshot = getScreenshotPath('rfq-cancelled');
    await page.screenshot({
      path: cancelledScreenshot,
      fullPage: true,
      captureBeyondViewport: true
    });
    console.log(`[INFO] Cancelled screenshot saved: ${cancelledScreenshot}`);

    // Return success response
    res.json({
      success: true,
      message: 'Form filled and cancelled successfully',
      screenshots: {
        filled: filledScreenshot,
        cancelled: cancelledScreenshot
      }
    });
    await updateIlsFormStatus(rfqId, 'success');

  } catch (error) {
    console.error('[ERROR] Form fill failed:', error.message);
    await updateIlsFormStatus(rfqId, 'failed');
    res.status(500).json({
      success: false,
      error: error.message || 'An unexpected error occurred'
    });

  } finally {
    // Clean up browser instance
    if (browser && !keepOpen) {
      try {
        await browser.close();
        console.log('[INFO] Browser closed');
      } catch (closeError) {
        console.error('[WARN] Error closing browser:', closeError.message);
      }
    } else if (keepOpen) {
      console.log('[INFO] Browser kept open for inspection');
    }
  }
});

// =============================================================================
// BROWSER AUTOMATION FUNCTIONS
// =============================================================================

/**
 * Launches a Puppeteer browser instance with optimized settings
 * @returns {Promise<Browser>} Puppeteer browser instance
 */
async function launchBrowser() {
  const launchOptions = {
    headless: HEADLESS ? 'new' : false,
    defaultViewport: VIEWPORT,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-default-apps',
      '--disable-sync',
      '--no-first-run',
      '--ignore-certificate-errors',
      '--ignore-certificate-errors-spki-list',
      '--disable-web-security',
      '--disable-features=IsolateOrigins,site-per-process',
      `--window-size=${VIEWPORT.width},${VIEWPORT.height}`
    ],
    protocolTimeout: 120000
  };

  // Only set custom Chrome path if explicitly provided via env var
  if (CHROME_PATH) {
    launchOptions.executablePath = CHROME_PATH;
  }

  console.log(`[INFO] Launching browser (headless: ${HEADLESS})`);
  console.log(`[INFO] Chrome path: ${launchOptions.executablePath || 'Puppeteer bundled'}`);
  return puppeteer.launch(launchOptions);
}

/**
 * Creates and configures a new browser page
 * @param {Browser} browser - Puppeteer browser instance
 * @returns {Promise<Page>} Configured page instance
 */
async function setupPage(browser) {
  const page = await browser.newPage();

  // Set viewport for consistent screenshots
  await page.setViewport(VIEWPORT);

  // Set a realistic user agent to avoid bot detection
  await page.setUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  );

  // Set extra HTTP headers
  await page.setExtraHTTPHeaders({
    'Accept-Language': 'en-US,en;q=0.9',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8'
  });

  // Configure timeouts
  page.setDefaultTimeout(DEFAULT_TIMEOUT);
  page.setDefaultNavigationTimeout(DEFAULT_TIMEOUT);

  // Log request failures for debugging
  page.on('requestfailed', (request) => {
    console.log(`[DEBUG] Request failed: ${request.url()} - ${request.failure()?.errorText}`);
  });

  // Log browser disconnections
  browser.on('disconnected', () => {
    console.log('[WARN] Browser disconnected unexpectedly');
  });

  return page;
}

// =============================================================================
// FORM FILLING FUNCTIONS
// =============================================================================

/**
 * Fills the ILSmart RFQ form with provided data
 *
 * ILSmart Form Field Patterns:
 * - Parts use ASP.NET repeater pattern: oQuoteItems_rptrItem__ctl{N}_fieldName
 * - Supplier comments: oSupplierCommentsNAttachments_txtComments
 * - Quote prepared by: quotePreparedBy
 *
 * @param {Page} page - Puppeteer page instance
 * @param {object} quoteDetails - Quote details object from payload
 */
async function fillRfqForm(page, quoteDetails) {
  const { items, supplier_comments, quote_prepared_by } = quoteDetails;

  // Fill each part's quote details
  if (items && items.length > 0) {
    console.log(`[INFO] Filling ${items.length} part(s)...`);

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const formattedTagDate = formatTagDate(item.tag_date);
      // ASP.NET repeater control index pattern
      const prefix = `oQuoteItems_rptrItem__ctl${i}_`;

      console.log(`[INFO] Part ${i + 1}: ${item.part_no || 'unknown'}`);

      // Skip filling if no_quote is true
      if (item.no_quote) {
        console.log(`  - Skipping part (no_quote: true)`);
        continue;
      }

      // Fill quantity available
      await fillInputField(page, `${prefix}txtOHQty1`, item.qty_available);

      // Fill traceability (dropdown)
      await selectDropdownOption(page, `${prefix}ddlOHTraceability1`, item.traceability);

      // Fill unit of measure
      await fillInputField(page, `${prefix}txtOHUnitMeasure1`, item.uom);

      // Fill price
      await fillInputField(page, `${prefix}txtOHPrice1`, item.price_usd);

      // Select price type (radio button)
      if (item.price_type) {
        const priceTypeLower = item.price_type.toLowerCase();
        if (priceTypeLower === 'outright') {
          await clickElement(page, `${prefix}rbOutrightOH1`);
        } else if (priceTypeLower === 'exchange') {
          await clickElement(page, `${prefix}rbExchangeOH1`);
        }
      }

      // Fill lead time
      await fillInputField(page, `${prefix}txtOHLead1`, item.lead_time);

      // Fill tag date (auto-normalized to MON-DD-YYYY)
      await fillRepeaterFieldBySuffix(page, 'txtOHDate1', i, formattedTagDate, { removeReadonly: true });

      // Fill minimum quantity (if provided)
      await fillRepeaterFieldBySuffix(page, 'txtOHMinQuantity1', i, item.min_qty);

      // Fill comments (if any)
      if (item.comments) {
        await fillInputField(page, `${prefix}txtOHComments1`, item.comments);
      }
    }
  }

  // Fill supplier comments textarea
  if (supplier_comments) {
    console.log('[INFO] Filling supplier comments...');
    await fillTextareaField(page, 'oSupplierCommentsNAttachments_txtComments', supplier_comments);
  }

  // Fill quote prepared by
  if (quote_prepared_by) {
    console.log('[INFO] Filling quote prepared by...');
    await fillInputField(page, 'quotePreparedBy', quote_prepared_by);
  }

  // Allow time for form to update
  await delay(2000);
  console.log('[INFO] Form fill complete');
}

/**
 * Fills an input field by ID using JavaScript evaluation for reliability
 * @param {Page} page - Puppeteer page instance
 * @param {string} id - Element ID (without #)
 * @param {string|number} value - Value to fill
 */
async function fillInputField(page, id, value, options = {}) {
  if (value === undefined || value === null) return;

  const stringValue = String(value);
  if (stringValue.length === 0) return;

  try {
    const selector = `#${id}`;
    await page.waitForSelector(selector, { timeout: 3000, visible: true });

    // Use page.evaluate for reliable value setting with event dispatch
    await page.evaluate((sel, val, opts) => {
      const element = document.querySelector(sel);
      if (element) {
        if (opts?.removeReadonly) {
          element.removeAttribute('readonly');
        }

        element.value = '';
        element.value = val;
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, selector, stringValue, options);

    // Click to ensure focus for any listeners
    await page.click(selector);
    await delay(100);

    console.log(`  - Filled: ${id} = "${value}"`);
  } catch (error) {
    console.log(`  - Skipped: ${id} (${error.message})`);
  }
}

/**
 * Fills a textarea field by ID
 * @param {Page} page - Puppeteer page instance
 * @param {string} id - Element ID (without #)
 * @param {string} value - Value to fill
 */
async function fillTextareaField(page, id, value) {
  if (!value) return;

  try {
    const selector = `#${id}`;
    await page.waitForSelector(selector, { timeout: 3000, visible: true });

    await page.evaluate((sel, val) => {
      const element = document.querySelector(sel);
      if (element) {
        element.value = '';
        element.value = val;
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, selector, String(value));

    console.log(`  - Filled textarea: ${id}`);
  } catch (error) {
    console.log(`  - Skipped textarea: ${id} (${error.message})`);
  }
}

/**
 * Selects an option from a dropdown by ID
 * @param {Page} page - Puppeteer page instance
 * @param {string} id - Element ID (without #)
 * @param {string} value - Option value to select
 */
async function selectDropdownOption(page, id, value) {
  if (!value) return;

  try {
    const selector = `#${id}`;
    await page.waitForSelector(selector, { timeout: 3000 });
    await page.select(selector, value);
    console.log(`  - Selected: ${id} = "${value}"`);
  } catch (error) {
    console.log(`  - Skipped dropdown: ${id} (${error.message})`);
  }
}

/**
 * Clicks an element by ID (used for radio buttons, checkboxes)
 * @param {Page} page - Puppeteer page instance
 * @param {string} id - Element ID (without #)
 */
async function clickElement(page, id) {
  try {
    const selector = `#${id}`;
    await page.waitForSelector(selector, { timeout: 3000 });
    await page.click(selector);
    console.log(`  - Clicked: ${id}`);
  } catch (error) {
    console.log(`  - Skipped click: ${id} (${error.message})`);
  }
}

/**
 * Cancels form submission by clicking cancel button or pressing Escape
 * @param {Page} page - Puppeteer page instance
 */
async function cancelFormSubmission(page) {
  console.log('[INFO] Cancelling form submission...');

  try {
    // Try to find and click cancel button by text content
    const cancelled = await page.evaluate(() => {
      const buttons = Array.from(
        document.querySelectorAll('button, a, input[type="button"], input[type="submit"]')
      );

      const cancelBtn = buttons.find((btn) =>
        btn.textContent?.toLowerCase().includes('cancel') ||
        btn.value?.toLowerCase().includes('cancel')
      );

      if (cancelBtn) {
        cancelBtn.click();
        return true;
      }
      return false;
    });

    if (cancelled) {
      console.log('[INFO] Cancel button clicked');
      await delay(500);
      return;
    }

    // Fallback: press Escape key
    console.log('[INFO] No cancel button found, pressing Escape');
    await page.keyboard.press('Escape');
    await delay(500);

  } catch (error) {
    console.log('[WARN] Cancel action failed:', error.message);
  }
}

// =============================================================================
// SERVER STARTUP
// =============================================================================

app.listen(PORT, () => {
  console.log('================================================');
  console.log('  ILSmart RFQ Form Filler API');
  console.log('================================================');
  console.log(`  Environment: ${IS_PRODUCTION ? 'PRODUCTION' : 'DEVELOPMENT'}`);
  console.log(`  Browser: ${HEADLESS ? 'Headless' : 'Windowed'}`);
  console.log(`  Server: http://localhost:${PORT}`);
  console.log('');
  console.log('  Endpoints:');
  console.log('    GET  /health       - Health check');
  console.log('    POST /api/fill-rfq - Fill RFQ form');
  console.log('================================================');
});

module.exports = app;
