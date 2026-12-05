import { createStandaloneApplication } from './standalone/application.js';
import { describeError } from './standalone/errors.js';

// Performance monitoring
const startTime = performance.now();

console.log('[Main] Starting application...');
console.log('[Main] Cesium available:', typeof globalThis.Cesium !== 'undefined');
document.title = 'Map Engine - Starting...';

// Initialize theme system
initializeTheme();

if (typeof globalThis.Cesium === 'undefined') {
  document.title = 'Map Engine - Cesium Load Failed';
  const loaderStatus = document.querySelector('#loading-screen .loader-status');
  if (loaderStatus) {
    loaderStatus.textContent = 'Error: Cesium failed to load from CDN. Check network.';
    loaderStatus.style.color = '#ff4444';
  }
  throw new Error('Cesium is not loaded');
}

// Enhanced safety timeout with progressive messaging
const BOOT_TIMEOUT_MS = 20000;
const safetyTimeout = setTimeout(() => {
  console.warn('[Main] Boot exceeded 20s — leaving the loader up with a reason');
  const status = document.querySelector('#loading-screen .loader-status');
  if (status) {
    status.textContent =
      'Still loading map data. Upstream feeds (satellites, live traffic) may be unreachable.';

    // Add loading spinner for better UX during long loads
    const loaderContent = document.querySelector('#loading-screen .loader-content');
    if (loaderContent) {
      loaderContent.innerHTML += `
        <div class="loading-spinner loading-spinner-lg" style="margin: 20px auto;"></div>
        <p style="margin-top: 15px; color: #ff8a3d;">Please wait...</p>
      `;
    }
  }
  const ls = document.getElementById('loading-screen');
  if (ls) ls.classList.add('loading-slow');
}, BOOT_TIMEOUT_MS);

const application = createStandaloneApplication({
  googleApiKey: '',
  allowQaRegistration: false,
});

// Enhanced application startup with better error handling and performance tracking
application.start().then(() => {
  const endTime = performance.now();
  const loadTime = endTime - startTime;

  console.log(`[Main] Application started successfully in ${loadTime.toFixed(2)}ms`);
  document.title = 'Map Engine - Ready';

  // Update loader with success state
  const loaderStatus = document.querySelector('#loading-screen .loader-status');
  if (loaderStatus) {
    loaderStatus.textContent = `Ready! Loaded in ${loadTime.toFixed(0)}ms`;
    loaderStatus.style.color = '#4ade80'; // Green success color

    // Hide loader after a brief delay to show success state
    setTimeout(() => {
      const loader = document.getElementById('loading-screen');
      if (loader) {
        loader.style.opacity = '0';
        loader.style.transition = 'opacity 0.5s ease';

        // Remove from DOM after transition
        setTimeout(() => {
          if (loader) loader.remove();
        }, 500);
      }
    }, 1500);
  }

  clearTimeout(safetyTimeout);

  // The route planner is built by the 'tools' phase (standalone/tools.js) and
  // torn down with the rest of the app. It reached 239 lines inline here while
  // drawing a straight great-circle line and calling it a route.
  console.log('[Main] Application started successfully');
}).catch((error) => {
  console.error("God's Eye View initialization failed:", error);
  document.title = 'Map Engine - Error';
  clearTimeout(safetyTimeout);
  const loaderStatus = document.querySelector('#loading-screen .loader-status');
  if (loaderStatus) {
    // An AggregateError hides its causes behind ".message", which is how a
    // missing DOM node reads as the unhelpful "Application startup and
    // cleanup failed". Surface the nested reasons, not the wrapper.
    const causes = error?.errors?.length
      ? error.errors.map((e) => e?.message || String(e)).join(' | ')
      : null;
    loaderStatus.textContent = 'Error: ' + (causes || error.message);
    loaderStatus.style.color = '#ff4444';

    // Add retry button for better UX
    const loaderContent = document.querySelector('#loading-screen .loader-content');
    if (loaderContent) {
      loaderContent.innerHTML += `
        <button id="retry-btn" class="btn btn-outline btn-sm" style="margin-top: 15px;">
          Retry Loading
        </button>
      `;

      // Add retry functionality
      const retryBtn = document.getElementById('retry-btn');
      if (retryBtn) {
        retryBtn.addEventListener('click', () => {
          window.location.reload();
        });
      }
    }
  }
});

// Theme management
function initializeTheme() {
  const storedTheme = localStorage.getItem('map-theme');
  const systemPrefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

  if (storedTheme === 'light' || (storedTheme !== 'dark' && systemPrefersDark)) {
    document.documentElement.setAttribute('data-theme', 'dark');
  } else if (storedTheme === 'dark' || (storedTheme !== 'light' && !systemPrefersDark)) {
    document.documentElement.setAttribute('data-theme', 'light');
  } else {
    // Follow system preference
    document.documentElement.setAttribute('data-theme', systemPrefersDark ? 'dark' : 'light');
  }

  // Update theme toggle icon
  updateThemeToggleIcon();
}

function updateThemeToggleIcon() {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const themeToggle = document.getElementById('theme-toggle');
  if (themeToggle) {
    themeToggle.innerHTML = isDark
      ? '<span class="material-symbols-outlined" aria-hidden="true">brightness_5</span>'
      : '<span class="material-symbols-outlined" aria-hidden="true">brightness_6</span>';
    themeToggle.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme');
  }
}

function toggleTheme() {
  const currentTheme = document.documentElement.getAttribute('data-theme');
  const newTheme = currentTheme === 'dark' ? 'light' : 'dark';

  document.documentElement.setAttribute('data-theme', newTheme);
  localStorage.setItem('map-theme', newTheme);
  updateThemeToggleIcon();

  // Add subtle animation for theme change
  document.documentElement.style.transition = 'background-color 0.3s ease, color 0.3s ease';
  setTimeout(() => {
    document.documentElement.style.transition = '';
  }, 300);
}

// Export for debugging and testing
// Advanced Performance Monitoring
class PerformanceMonitor {
  constructor() {
    this.metrics = {
      loadTime: 0,
      firstPaint: 0,
      firstContentfulPaint: 0,
      largestContentfulPaint: 0,
      cumulativeLayoutShift: 0,
      firstInputDelay: 0
    };
    this.observers = [];
  }

  init() {
    // Load time
    this.metrics.loadTime = performance.now();

    // Paint timing
    if ('performance' in window) {
      const paintEntries = performance.getEntriesByType('paint');
      paintEntries.forEach(entry => {
        if (entry.name === 'first-paint') this.metrics.firstPaint = entry.startTime;
        if (entry.name === 'first-contentful-paint') this.metrics.firstContentfulPaint = entry.startTime;
      });
    }

    // Largest Contentful Paint
    if (typeof PerformanceObserver !== 'undefined') {
      const lcpObserver = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const lastEntry = entries[entries.length - 1];
        this.metrics.largestContentfulPaint = lastEntry.startTime;
      });
      lcpObserver.observe({ entryTypes: ['largest-contentful-paint'] });
      this.observers.push(lcpObserver);
    }

    // Cumulative Layout Shift
    if (typeof PerformanceObserver !== 'undefined') {
      const clsObserver = new PerformanceObserver((list) => {
        let clsScore = 0;
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) {
            clsScore += entry.value;
          }
        }
        this.metrics.cumulativeLayoutShift = clsScore;
      });
      clsObserver.observe({ entryTypes: ['layout-shift'] });
      this.observers.push(clsObserver);
    }

    // First Input Delay
    if (typeof PerformanceObserver !== 'undefined') {
      const fidObserver = new PerformanceObserver((list) => {
        const firstEntry = list.getEntries()[0];
        this.metrics.firstInputDelay = firstEntry.processingStart - firstEntry.startTime;
      });
      fidObserver.observe({ entryTypes: ['first-input'] });
      this.observers.push(fidObserver);
    }
  }

  getMetrics() {
    return { ...this.metrics };
  }

  report() {
    const metrics = this.getMetrics();
    console.log('[Performance]', JSON.stringify(metrics, null, 2));
    return metrics;
  }

  disconnect() {
    this.observers.forEach(observer => observer.disconnect());
  }
}

// Advanced State Management
class StateManager {
  constructor() {
    this.state = new Map();
    this.listeners = new Map();
  }

  set(key, value) {
    const oldValue = this.state.get(key);
    this.state.set(key, value);

    // Notify listeners
    if (this.listeners.has(key)) {
      this.listeners.get(key).forEach(listener => listener(value, oldValue));
    }

    // Persist to localStorage if it's a tracked state
    if (key.startsWith('tracked:')) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch (e) {
        console.warn('Failed to persist state:', e);
      }
    }

    return this;
  }

  get(key, defaultValue) {
    const value = this.state.get(key);
    if (value !== undefined) return value;

    // Try to load from localStorage for tracked states
    if (key.startsWith('tracked:')) {
      try {
        const stored = localStorage.getItem(key);
        if (stored !== null) {
          const parsed = JSON.parse(stored);
          this.state.set(key, parsed);
          return parsed;
        }
      } catch (e) {
        console.warn('Failed to load state from storage:', e);
      }
    }

    return defaultValue;
  }

  delete(key) {
    const value = this.state.get(key);
    this.state.delete(key);

    // Remove from localStorage
    if (key.startsWith('tracked:')) {
      try {
        localStorage.removeItem(key);
      } catch (e) {
        console.warn('Failed to remove state from storage:', e);
      }
    }

    return value;
  }

  subscribe(key, listener) {
    if (!this.listeners.has(key)) {
      this.listeners.set(key, new Set());
    }
    this.listeners.get(key).add(listener);

    // Return unsubscribe function
    return () => {
      if (this.listeners.has(key)) {
        this.listeners.get(key).delete(listener);
        if (this.listeners.get(key).size === 0) {
          this.listeners.delete(key);
        }
      }
    };
  }

  clear() {
    this.state.clear();
    this.listeners.clear();

    // Clear tracked states from localStorage
    Object.keys(localStorage).forEach(key => {
      if (key.startsWith('tracked:')) {
        localStorage.removeItem(key);
      }
    });
  }

  getAll() {
    return Object.fromEntries(this.state);
  }
}

// Initialize state manager
const stateManager = new StateManager();

// Initialize performance monitor
const perfMonitor = new PerformanceMonitor();

// Application lifecycle events
function onAppReady() {
  perfMonitor.init();
  const metrics = perfMonitor.report();

  // Show performance badge in development
  if (import.meta.env?.DEV) {
    const perfBadge = document.createElement('div');
    perfBadge.className = 'badge badge-sm badge-interactive';
    perfBadge.style.position = 'fixed';
    perfBadge.style.bottom = '20px';
    perfBadge.style.right = '20px';
    perfBadge.style.zIndex = '1000';
    perfBadge.innerHTML = `⚡ ${metrics.loadTime.toFixed(0)}ms`;
    perfBadge.title = `Load Time: ${metrics.loadTime.toFixed(0)}ms`;
    document.body.appendChild(perfBadge);

    // Auto-remove after 5 seconds
    setTimeout(() => {
      if (perfBadge.parentNode) {
        perfBadge.remove();
      }
    }, 5000);
  }
}

function onAppError() {
  // Report errors to performance monitor
  console.error('[Performance] Application error occurred');

  // Track error state
  stateManager.set('tracked:lastError', {
    timestamp: Date.now(),
    message: 'Application error occurred'
  });
}

// Initialize theme toggle button after DOM is loaded
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    const themeToggle = document.getElementById('theme-toggle');
    if (themeToggle) {
      themeToggle.addEventListener('click', toggleTheme);
    }

    // Initialize performance monitoring
    onAppReady();

    // Restore theme from state manager
    const savedTheme = stateManager.get('tracked:theme');
    if (savedTheme) {
      document.documentElement.setAttribute('data-theme', savedTheme);
      updateThemeToggleIcon();
    }
  });
} else {
  const themeToggle = document.getElementById('theme-toggle');
  if (themeToggle) {
    themeToggle.addEventListener('click', toggleTheme);
  }

  // Initialize performance monitoring
  onAppReady();

  // Restore theme from state manager
  const savedTheme = stateManager.get('tracked:theme');
  if (savedTheme) {
    document.documentElement.setAttribute('data-theme', savedTheme);
    updateThemeToggleIcon();
  }
}

// Advanced Error Boundary and Recovery System
class ErrorBoundary {
  constructor() {
    this.errorHandlers = new Set();
    this.recoveryStrategies = new Map();
    this.isErrorActive = false;
  }

  addHandler(handler) {
    this.errorHandlers.add(handler);
    return () => this.errorHandlers.delete(handler);
  }

  addRecoveryStrategy(errorType, strategy) {
    this.recoveryStrategies.set(errorType, strategy);
  }

  handleError(error, context = {}) {
    // Prevent recursive error handling
    if (this.isErrorActive) {
      console.error('[ErrorBoundary] Recursive error prevented:', error);
      return false;
    }

    this.isErrorActive = true;

    try {
      console.error('[ErrorBoundary] Error caught:', error);
      console.error('[ErrorBoundary] Context:', context);

      // Notify all error handlers
      this.errorHandlers.forEach(handler => {
        try {
          handler(error, context);
        } catch (handlerError) {
          console.error('[ErrorBoundary] Error in handler:', handlerError);
        }
      });

      // Try recovery strategies
      let recovered = false;
      for (const [errorType, strategy] of this.recoveryStrategies) {
        if (error instanceof errorType || error.message.includes(errorType)) {
          try {
            const result = strategy(error, context);
            if (result === true) {
              recovered = true;
              break;
            }
          } catch (recoveryError) {
            console.error('[ErrorBoundary] Recovery strategy failed:', recoveryError);
          }
        }
      }

      // Show user-friendly error UI if not recovered
      if (!recovered) {
        this.showErrorUI(error, context);
      }

      // Track error state
      stateManager.set('tracked:lastError', {
        timestamp: Date.now(),
        message: error.message,
        type: error.constructor.name,
        context
      });

      return recovered;
    } finally {
      this.isErrorActive = false;
    }
  }

  showErrorUI(error, context) {
    // Remove any existing error UI
    this.removeErrorUI();

    // Create error container
    const errorContainer = document.createElement('div');
    errorContainer.className = 'error-boundary';
    errorContainer.style.position = 'fixed';
    errorContainer.style.top = '0';
    errorContainer.style.left = '0';
    errorContainer.style.right = '0';
    errorContainer.style.bottom = '0';
    errorContainer.style.backgroundColor = 'rgba(0, 0, 0, 0.8)';
    errorContainer.style.color = 'var(--text-primary)';
    errorContainer.style.display = 'flex';
    errorContainer.style.flexDirection = 'column';
    errorContainer.style.alignItems = 'center';
    errorContainer.style.justifyContent = 'center';
    errorContainer.style.zIndex = '9999';
    errorContainer.style.fontFamily = 'var(--font-sans)';
    errorContainer.style.padding = 'var(--spacing-6)';

    // Error icon
    const errorIcon = document.createElement('div');
    errorIcon.innerHTML = '<span class="material-symbols-outlined" style="font-size: 48px; margin-bottom: var(--spacing-4); color: #ff6b6b;">error</span>';
    errorContainer.appendChild(errorIcon);

    // Error title
    const errorTitle = document.createElement('h2');
    errorTitle.textContent = 'Something went wrong';
    errorTitle.style.marginBottom = 'var(--spacing-2)';
    errorTitle.style.fontSize = 'var(--text-xl)';
    errorContainer.appendChild(errorTitle);

    // Error message
    const errorMessage = document.createElement('p');
    errorMessage.textContent = error.message || 'An unknown error occurred';
    errorMessage.style.marginBottom = 'var(--spacing-4)';
    errorMessage.style.maxWidth = '80%';
    errorMessage.style.textAlign = 'center';
    errorMessage.style.color = 'var(--text-secondary)';
    errorContainer.appendChild(errorMessage);

    // Context info (in development)
    if (import.meta.env?.DEV && context) {
      const contextInfo = document.createElement('div');
      contextInfo.style.fontSize = 'var(--text-xs)';
      contextInfo.style.color = 'var(--text-dim)';
      contextInfo.style.marginBottom = 'var(--spacing-4)';
      contextInfo.style.textAlign = 'center';
      contextInfo.style.maxWidth = '90%';
      contextInfo.style.fontFamily = 'var(--font-mono)';
      contextInfo.innerHTML = `<code>${JSON.stringify(context, null, 2).replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code>`;
      errorContainer.appendChild(contextInfo);
    }

    // Retry button
    const retryButton = document.createElement('button');
    retryButton.textContent = 'Try Again';
    retryButton.className = 'btn btn-primary btn-lg';
    retryButton.style.marginTop = 'var(--spacing-4)';
    retryButton.addEventListener('click', () => {
      this.removeErrorUI();
      window.location.reload();
    });
    errorContainer.appendChild(retryButton);

    // Support email/link
    const supportLink = document.createElement('a');
    supportLink.href = 'mailto:support@mapengine.com?subject=Application%20Error';
    supportLink.textContent = 'Report this issue';
    supportLink.style.marginTop = 'var(--spacing-2)';
    supportLink.style.color = 'var(--accent)';
    supportLink.style.textDecoration = 'underline';
    errorContainer.appendChild(supportLink);

    // Add to document
    document.body.appendChild(errorContainer);

    // Add animation
    errorContainer.style.opacity = '0';
    errorContainer.style.transform = 'scale(0.95)';
    requestAnimationFrame(() => {
      errorContainer.style.transition = 'opacity 0.3s ease, transform 0.3s ease';
      errorContainer.style.opacity = '1';
      errorContainer.style.transform = 'scale(1)';
    });
  }

  removeErrorUI() {
    const existingError = document.querySelector('.error-boundary');
    if (existingError) {
      existingError.style.transition = 'opacity 0.3s ease';
      existingError.style.opacity = '0';
      setTimeout(() => {
        if (existingError.parentNode) {
          existingError.remove();
        }
      }, 300);
    }
  }
}

// Initialize error boundary
const errorBoundary = new ErrorBoundary();

// Global error handler
window.addEventListener('error', (event) => {
  errorBoundary.handleError(event.error, {
    type: 'window.error',
    filename: event.filename,
    lineno: event.lineno,
    colno: event.colno
  });
});

// Unhandled promise rejection handler
window.addEventListener('unhandledrejection', (event) => {
  errorBoundary.handleError(event.reason, {
    type: 'unhandledrejection',
    promise: event.promise
  });
});

// Add recovery strategies
errorBoundary.addRecoveryStrategy('NetworkError', (error) => {
  console.log('[ErrorBoundary] Attempting network recovery...');
  // In a real app, this might retry the failed request
  return false; // Let the UI show for manual retry
});

errorBoundary.addRecoveryStrategy('TimeoutError', (error) => {
  console.log('[ErrorBoundary] Attempting timeout recovery...');
  // Could retry with exponential backoff
  return false;
});

// Export for debugging and testing
// Micro-interaction System
class MicroInteraction {
  static createButtonRipple(button, event) {
    const rect = button.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    const ripple = document.createElement('span');
    ripple.className = 'button-ripple';
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;
    ripple.style.width = '0px';
    ripple.style.height = '0px';
    ripple.style.backgroundColor = 'rgba(255, 255, 255, 0.3)';

    button.appendChild(ripple);

    // Trigger reflow to enable animation
    ripple.offsetWidth;

    // Start animation
    ripple.style.width = `${Math.max(rect.width, rect.height) * 2}px`;
    ripple.style.height = `${Math.max(rect.width, rect.height) * 2}px`;

    // Remove after animation
    setTimeout(() => {
      ripple.remove();
    }, 600);
  }

  static createButtonHoverEffect(button) {
    button.addEventListener('mouseenter', (e) => {
      button.style.transform = 'translateY(-2px)';
      button.style.boxShadow = 'var(--shadow-md)';
    });

    button.addEventListener('mouseleave', (e) => {
      button.style.transform = 'translateY(0)';
      button.style.boxShadow = 'var(--shadow-sm)';
    });

    button.addEventListener('mousedown', (e) => {
      button.style.transform = 'translateY(0)';
      this.createButtonRipple(button, e);
    });

    button.addEventListener('mouseup', (e) => {
      button.style.transform = 'translateY(-2px)';
    });
  }

  static init() {
    // Auto-enhance buttons with micro-interactions
    const buttons = document.querySelectorAll('button:not(.no-micro-interaction)');
    buttons.forEach(button => {
      this.createButtonHoverEffect(button);
    });
  }
}

// Initialize micro-interactions after DOM is loaded
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    MicroInteraction.init();
  });
} else {
  MicroInteraction.init();
}

export { application, startTime, initializeTheme, toggleTheme, perfMonitor, stateManager, errorBoundary, MicroInteraction };
