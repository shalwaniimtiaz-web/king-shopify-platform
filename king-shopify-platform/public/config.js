// File: /king-shopify-platform/public/config.js
window.AppConfig = {
    // Auto-detect if we're on localhost
    isLocal: window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1',
    
    // Base URL for API (port 3000 for local, same domain for production)
    baseUrl: (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') 
        ? 'http://localhost:3000' 
        : '',
    
    // Site path for pages
    sitePath: '/king-shopify-platform/public',
    
    // Helper to get full page URL
    pageUrl: function(path) {
        return this.sitePath + path;
    },
    
    // Helper to get full API URL
    apiUrl: function(path) {
        return this.baseUrl + '/api' + path;
    }
};

// Global navigation function
window.goTo = function(path) {
    window.location.href = AppConfig.pageUrl(path);
};

// Global API URL function
window.apiUrl = function(path) {
    return AppConfig.apiUrl(path);
};

// Global fetch with automatic base URL
window.apiFetch = function(path, options = {}) {
    return fetch(AppConfig.apiUrl(path), options);
};

// Log config on load (for debugging)
console.log('App Config loaded:', {
    isLocal: AppConfig.isLocal,
    baseUrl: AppConfig.baseUrl,
    sitePath: AppConfig.sitePath
});