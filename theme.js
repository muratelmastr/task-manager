// Color theme: 'system' (default, follows the OS setting), 'light' or 'dark'.
// Loaded in <head> so the theme is applied before the page paints.
(function () {
  'use strict';
  var KEY = 'taskManager.theme';
  var CHOICES = ['system', 'light', 'dark'];
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var listeners = [];
  var memory = null; // used when localStorage is unavailable

  function choice() {
    var v = memory;
    try { v = localStorage.getItem(KEY); } catch (e) { /* storage unavailable */ }
    return CHOICES.indexOf(v) > 0 ? v : 'system';
  }

  function resolved() {
    var c = choice();
    if (c !== 'system') return c;
    return media && media.matches ? 'dark' : 'light';
  }

  var lastChoice = null;
  function apply() {
    var theme = resolved();
    var c = choice();
    if (document.documentElement.dataset.theme === theme && c === lastChoice) return;
    lastChoice = c;
    document.documentElement.dataset.theme = theme;
    listeners.forEach(function (fn) { fn(theme, c); });
  }

  function set(value) {
    memory = value;
    try {
      if (value === 'light' || value === 'dark') localStorage.setItem(KEY, value);
      else localStorage.removeItem(KEY);
    } catch (e) { /* storage unavailable: the choice lasts for this page only */ }
    apply();
  }

  if (media) {
    var onSystemChange = function () { if (choice() === 'system') apply(); };
    if (media.addEventListener) media.addEventListener('change', onSystemChange);
    else if (media.addListener) media.addListener(onSystemChange);
  }
  // Keeps other open tabs in sync.
  window.addEventListener('storage', function (e) { if (e.key === KEY || e.key === null) apply(); });

  window.appTheme = {
    choice: choice,
    resolved: resolved,
    set: set,
    onChange: function (fn) { listeners.push(fn); },
  };
  apply();
})();
