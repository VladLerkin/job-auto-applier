const http = require('http');
const path = require('path');
const os = require('os');
const { logToFile } = require('./logger');

function isCdpReady(port = 9222) {
    return new Promise((resolve) => {
        const req = http.get(`http://127.0.0.1:${port}/json/version`, { timeout: 1000 }, (res) => {
            res.resume();
            resolve(res.statusCode === 200);
        });
        req.on('error', () => resolve(false));
        req.on('timeout', () => {
            req.destroy();
            resolve(false);
        });
    });
}

/**
 * Launch a dedicated Chrome instance with the extension pre-loaded.
 * Reuses an already-running Chrome on port 9222 if available.
 */
async function startDedicatedBrowser() {
    try {
        if (await isCdpReady(9222)) {
            console.log("Dedicated Browser already running on port 9222 — reusing existing window.");
            return;
        }
        console.log("\nLaunching dedicated Job Browser with pre-installed extension...");
        const userDataDir = path.join(os.homedir(), '.ai-job-profile');
        const extensionPath = path.resolve(__dirname, '../../chrome-extension'); 
        
        // Launch Chrome natively based on the OS
        const { exec } = require('child_process');
        if (os.platform() === 'win32') {
            exec(`start "" chrome --remote-debugging-port=9222 --user-data-dir="${userDataDir}" --load-extension="${extensionPath}"`);
        } else if (os.platform() === 'darwin') {
            exec(`open -n -a "Google Chrome" --args --remote-debugging-port=9222 --user-data-dir="${userDataDir}" --load-extension="${extensionPath}"`);
        } else {
            exec(`google-chrome --remote-debugging-port=9222 --user-data-dir="${userDataDir}" --load-extension="${extensionPath}"`);
        }
        
        // Wait for it to open port
        await new Promise(r => setTimeout(r, 2000));
        console.log("Dedicated Browser is ready! (Keep this window open)");
    } catch (e) {
        console.error("Failed to launch dedicated browser:", e.message);
    }
}

/**
 * Connect to a running Chrome instance via CDP.
 * @returns {Object} The Playwright browser object.
 */
async function connectToBrowser() {
    const { chromium } = require('playwright');
    return chromium.connectOverCDP('http://localhost:9222');
}

module.exports = { startDedicatedBrowser, connectToBrowser };
