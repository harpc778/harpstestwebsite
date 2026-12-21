/* ---------------------------------------------------------
   SEO & AEO Analyzer (/seo-aeo-tools/seo-aeo-analyzer)

   Sends two URLs to the analyzer API, which fetches the raw
   source HTML of each page and returns the extracted SEO data.
   This script renders that data side by side in nine tabs,
   with a filter, an example report and CSV/JSON/Markdown
   exports. Either page can fail without breaking the other.
--------------------------------------------------------- */
(function () {
  'use strict';

  /* ---------- Small helpers ---------- */

  var $ = function (id) { return document.getElementById(id); };

  // Escape any value before it goes into innerHTML. Page data is untrusted.
  function esc(value) {
    return String(value === null || value === undefined ? '—' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // Turn any value into readable text for tables and exports.
  function fmt(value) {
    if (Array.isArray(value)) return value.join('\n') || '—';
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value === 'object') return JSON.stringify(value, null, 2);
    return String(value);
  }

  /* ---------- Settings ---------- */

  var form = $('compare-form');
  var isLocal = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  // The API runs as a separate app. Locally it runs on port 3000.
  var API_URL = isLocal ? 'http://localhost:3000/api/seo-aeo-analyzer' : form.getAttribute('data-api');

  var TABS = {
    Overview: 'Metadata and page-level signals.',
    Headings: 'Heading tags in document order, with hierarchy.',
    Links: 'All anchor elements, including internal and external destinations.',
    Images: 'Image sources, alt attributes and declared dimensions.',
    Schema: 'Extracted structured data (syntax inspection, not rich-result eligibility).',
    Social: 'Open Graph and Twitter Card properties.',
    International: 'Alternate URLs and language annotations found in the source.',
    Technical: 'Response headers, redirects and conventional discovery URLs.',
    Content: 'Approximate main-content extraction and page text.'
  };

  // Tabs that show a list of elements per page, and the data key for each.
  var LIST_KEYS = { Headings: 'headings', Links: 'links', Images: 'images', Schema: 'schema', Social: 'social', International: 'hreflang' };

  var STAT_LABELS = {
    words: 'Total words', mainWords: 'Main content words', internal: 'Internal links', external: 'External links',
    uniqueInternal: 'Unique internal links', uniqueExternal: 'Unique external links', images: 'Images',
    missingAlt: 'Missing alt attributes', emptyAlt: 'Empty alt attributes', schema: 'Schema blocks'
  };

  var JS_NOTE = 'This page may rely on JavaScript to load its content, so AI crawlers that don\'t run JavaScript may see little or nothing here.';

  /* ---------- State ---------- */

  var data = [];          // [{ok, data} | {ok:false, error}] for the two URLs
  var active = 'Overview';
  var isDemo = false;

  // The analyzed page at index i, or null if it failed.
  function page(i) { return data[i] && data[i].ok ? data[i].data : null; }
  // Apply fn to both pages, keeping null for a failed page.
  function pair(fn) { return [0, 1].map(function (i) { return page(i) ? fn(page(i)) : null; }); }
  function row(name, values) { return { name: name, values: values }; }

  function jsDependence(p) {
    var r = p.rendering;
    if (!r) return 'Not checked';
    return r.likelyJsDependent ? 'Likely: ' + r.reasons.join('; ') : 'Not detected' + (r.reasons.length ? ' (' + r.reasons.join('; ') + ')' : '');
  }

  /* ---------- Table rows for the Overview, Technical and Content tabs ---------- */

  function overviewRows() {
    var props = [
      ['Page title', 'title'], ['Title characters', 'titleLength'], ['Meta description', 'descriptions'],
      ['Description characters', 'descriptionLengths'], ['Canonical URL', 'canonical'], ['Meta robots', 'robots'],
      ['Googlebot robots', 'googlebot'], ['X-Robots-Tag', 'xrobots'], ['Indexability signal', 'indexability'],
      ['HTML language', 'language'], ['Viewport', 'viewport'], ['Charset', 'charset']
    ];
    var statKeys = Object.keys((page(0) || page(1) || {}).stats || {});
    return [
      row('Final URL', pair(function (p) { return p.url; })),
      row('HTTP status', pair(function (p) { return p.status; })),
      row('Looks JavaScript-dependent', pair(jsDependence))
    ].concat(props.map(function (prop) {
      return row(prop[0], pair(function (p) { return p.overview[prop[1]]; }));
    })).concat(statKeys.map(function (k) {
      return row(STAT_LABELS[k] || k, pair(function (p) { return p.stats[k]; }));
    }));
  }

  function technicalRows() {
    var headerNames = {};
    pair(function (p) { return Object.keys(p.technical.headers); }).forEach(function (keys) {
      (keys || []).forEach(function (k) { headerNames[k] = true; });
    });
    return [
      row('Redirect chain', pair(function (p) { return p.redirects.map(function (r) { return r.status + ' ' + r.from + ' → ' + r.to; }); })),
      row('Robots.txt location (unverified)', pair(function (p) { return p.technical.robotsTxt; })),
      row('Sitemap location (unverified)', pair(function (p) { return p.technical.sitemap; })),
      row('Pagination', pair(function (p) { return p.technical.pagination; }))
    ].concat(Object.keys(headerNames).sort().map(function (k) {
      return row(k, pair(function (p) { return p.technical.headers[k]; }));
    }));
  }

  function contentRows() {
    return [
      row('Looks JavaScript-dependent', pair(jsDependence)),
      row('Main content words', pair(function (p) { return p.stats.mainWords; })),
      row('Total words', pair(function (p) { return p.stats.words; })),
      row('Paragraphs', pair(function (p) { return p.content.paragraphs; })),
      row('Tables', pair(function (p) { return p.content.tables; })),
      row('Lists', pair(function (p) { return p.content.lists; })),
      row('Main content text', pair(function (p) { return p.content.mainText; })),
      row('Total page text', pair(function (p) { return p.content.totalText; }))
    ];
  }

  /* ---------- Filtering ---------- */

  function query() { return $('search').value.toLowerCase().trim(); }
  function matches(value) { return !query() || JSON.stringify(value).toLowerCase().indexOf(query()) !== -1; }

  /* ---------- Rendering ---------- */

  function tag(text) { return '<span class="sa-tag">' + esc(text) + '</span>'; }
  function line(label, value) { return '<p class="sa-small">' + esc(label) + ': ' + esc(fmt(value)) + '</p>'; }

  // A warning for each page that looks JavaScript-dependent (Overview and Content tabs).
  function jsFlags() {
    return [0, 1].map(function (i) {
      var p = page(i);
      if (!p || !p.rendering || !p.rendering.likelyJsDependent) return '';
      return '<div class="notice warn sa-js-flag"><strong>' + (i ? 'Second' : 'First') + ' URL looks JavaScript-dependent.</strong> ' +
        esc(JS_NOTE) + ' <span class="sa-small">Signals: ' + esc(p.rendering.reasons.join('; ')) + '.</span></div>';
    }).join('');
  }

  function table(rows) {
    var visible = rows.filter(matches);
    if (!visible.length) return '<div class="sa-empty">No matching elements.</div>';
    return '<div class="table-scroll"><table class="data sa-table"><thead><tr><th scope="col">SEO element</th><th scope="col">First URL</th><th scope="col">Second URL</th></tr></thead><tbody>' +
      visible.map(function (r) {
        return '<tr><th scope="row">' + esc(r.name) + '</th>' + r.values.map(function (v) { return '<td>' + esc(fmt(v)) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }

  // One element (heading, link, image...) in the two-column list tabs.
  function item(x) {
    switch (active) {
      case 'Headings':
        return '<div class="sa-level-' + x.level + '">' + tag('H' + x.level) + '<strong>' + esc(x.text || '(Empty heading)') + '</strong></div>';
      case 'Links':
        return tag(x.type) + '<strong>' + esc(x.anchor || '(No anchor text)') + '</strong>' + line('URL', x.url) +
          line('Rel', x.rel || 'none') + line('Location', x.section) + line('Follow attribute signal', x.follow ? 'Follow' : 'Restricted');
      case 'Images':
        return '<strong>' + esc(x.url || '(Missing source)') + '</strong>' +
          line('Alt text', x.alt === null ? 'Missing attribute' : x.alt === '' ? 'Empty (may be decorative)' : x.alt) +
          line('Dimensions', [x.width || '—', x.height || '—'].join(' × ')) + line('Loading', x.loading) + line('Srcset', x.srcset);
      case 'Schema':
        return tag(x.format) + '<strong>' + esc(x.types.join(', ') || 'Unspecified type') + '</strong>' +
          (x.error ? '<p class="sa-warn">' + esc(x.error) + '</p>' : '') +
          '<details><summary>View raw markup</summary><pre class="sa-raw">' + esc(x.raw) + '</pre></details>';
      case 'Social':
        return '<strong>' + esc(x.key) + '</strong>' + line('Content', x.value);
      case 'International':
        return tag(x.language) + '<strong>' + esc(x.url) + '</strong>' + line('Rel', x.rel);
    }
    return '';
  }

  function listColumns() {
    return '<div class="sa-twocol">' + [0, 1].map(function (i) {
      var list = (page(i) && page(i)[LIST_KEYS[active]]) || [];
      var filtered = list.filter(matches);
      var body = filtered.length
        ? filtered.map(function (x) { return '<div class="sa-item">' + item(x) + '</div>'; }).join('')
        : '<div class="sa-empty">' + (page(i) ? 'No matching elements.' : 'Page unavailable.') + '</div>';
      return '<div class="sa-col ' + (i ? 'sa-b' : 'sa-a') + '"><div class="sa-col-title">' + (i ? 'Second URL' : 'First URL') +
        ' <span class="sa-small">· ' + filtered.length + ' / ' + list.length + '</span></div>' + body + '</div>';
    }).join('') + '</div>';
  }

  function renderTab() {
    $('section-title').textContent = active;
    $('section-desc').textContent = TABS[active];
    Array.prototype.forEach.call(document.querySelectorAll('#tabs button'), function (b) {
      var selected = b.textContent === active;
      b.setAttribute('aria-selected', String(selected));
      b.tabIndex = selected ? 0 : -1;
    });
    var body = $('report-body');
    if (active === 'Overview') body.innerHTML = jsFlags() + table(overviewRows());
    else if (active === 'Content') body.innerHTML = jsFlags() + table(contentRows());
    else if (active === 'Technical') body.innerHTML = table(technicalRows());
    else body.innerHTML = listColumns();
  }

  function render() {
    $('results').hidden = false;
    $('report-label').textContent = isDemo ? 'Example report: fictional data' : 'Source HTML analysis · ' + new Date().toLocaleString();

    $('pages').innerHTML = [0, 1].map(function (i) {
      var p = page(i);
      var flag = p && p.rendering && p.rendering.likelyJsDependent ? ' <span class="sa-tag sa-tag-warn">Looks JS-dependent</span>' : '';
      return '<div class="sa-page-card ' + (i ? 'sa-b' : 'sa-a') + '"><span class="sa-small">' + (i ? 'Second URL' : 'First URL') + '</span>' +
        '<b>' + esc(p ? p.url : 'Unable to analyze') + '</b>' +
        '<span class="sa-small' + (p ? '' : ' sa-warn') + '">' + esc(p ? 'HTTP ' + p.status : data[i] && data[i].error) + '</span>' + flag + '</div>';
    }).join('');

    var metrics = [['Main words', 'mainWords'], ['H1 tags', 'H1'], ['Internal links', 'internal'], ['External links', 'external'], ['Schema blocks', 'schema']];
    $('metrics').innerHTML = metrics.map(function (m) {
      var a = page(0) ? page(0).stats[m[1]] : null;
      var b = page(1) ? page(1).stats[m[1]] : null;
      return '<div class="sa-metric"><span class="sa-small">' + m[0] + '</span><strong><b class="sa-val-a">' + esc(a) +
        '</b><span>vs</span><b class="sa-val-b">' + esc(b) + '</b></strong></div>';
    }).join('');

    active = 'Overview';
    $('search').value = '';
    renderTab();
  }

  /* ---------- Tabs ---------- */

  $('tabs').innerHTML = Object.keys(TABS).map(function (t) {
    return '<button type="button" role="tab" aria-selected="false" aria-controls="report-body">' + t + '</button>';
  }).join('');

  $('tabs').addEventListener('click', function (e) {
    if (e.target.tagName !== 'BUTTON') return;
    active = e.target.textContent;
    $('search').value = '';
    renderTab();
  });

  // Arrow keys move between tabs.
  $('tabs').addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    var names = Object.keys(TABS);
    var next = (names.indexOf(active) + (e.key === 'ArrowRight' ? 1 : names.length - 1)) % names.length;
    active = names[next];
    $('search').value = '';
    renderTab();
    document.querySelectorAll('#tabs button')[next].focus();
  });

  $('search').addEventListener('input', renderTab);

  /* ---------- Compare two URLs ---------- */

  function setBusy(busy) {
    $('submit').disabled = busy;
    $('demo').disabled = busy;
    form.setAttribute('aria-busy', String(busy));
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    setBusy(true);
    $('status').textContent = 'Retrieving both pages and extracting SEO elements…';
    $('results').hidden = true;
    isDemo = false;

    fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [$('url-a').value, $('url-b').value] })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (result) {
        if (!res.ok) throw new Error(result.error || 'Request failed. Please try again.');
        data = result.results;
        render();
        $('status').textContent = data.every(function (x) { return x.ok; })
          ? 'Comparison complete.'
          : 'One or both pages could not be retrieved. See the report for details.';
      });
    }).catch(function (err) {
      $('status').textContent = err instanceof TypeError
        ? 'Could not reach the analyzer. Please try again in a moment.'
        : err.message;
    }).then(function () { setBusy(false); });
  });

  /* ---------- Example report (fictional data, no requests) ---------- */

  // n = 0: "your site", which sends thin source HTML (a JavaScript-rendered page).
  // n = 1: a competitor that sends its content in the HTML.
  function sample(n) {
    var domain = n ? 'https://competitor.example' : 'https://your-site.example';
    var headings = n
      ? [{ level: 1, text: 'Enterprise SEO agency' }, { level: 2, text: 'Our services' }, { level: 3, text: 'Technical SEO' }, { level: 2, text: 'Case studies' }]
      : [{ level: 2, text: 'Our services' }];
    var title = n ? 'Enterprise SEO agency' : 'Enterprise SEO services';
    return {
      ok: true,
      data: {
        url: domain + '/seo/', status: 200, redirects: [],
        overview: {
          title: title, titleLength: title.length, descriptions: ['SEO services for growth teams.'], descriptionLengths: [29],
          canonical: [domain + '/seo/'], robots: ['index, follow'], googlebot: [], xrobots: '',
          indexability: 'No noindex directive detected', language: 'en', viewport: ['width=device-width'], charset: 'UTF-8'
        },
        stats: {
          words: n ? 1230 : 64, mainWords: n ? 970 : 12, H1: n ? 1 : 0, H2: n ? 2 : 1, H3: n ? 1 : 0, H4: 0, H5: 0, H6: 0,
          internal: 1, external: 1, uniqueInternal: 1, uniqueExternal: 1, images: 1, missingAlt: n ? 0 : 1, emptyAlt: 0, schema: n ? 1 : 0
        },
        headings: headings,
        links: [
          { anchor: 'About us', url: domain + '/about', type: 'Internal', rel: '', follow: true, section: 'main' },
          { anchor: 'Search Central', url: 'https://developers.google.com/search', type: 'External', rel: 'nofollow', follow: false, section: 'main' }
        ],
        images: [{ url: domain + '/hero.webp', alt: n ? 'SEO consulting' : null, width: '1200', height: '800', loading: 'lazy', srcset: '' }],
        schema: n ? [{ types: ['Service'], format: 'JSON-LD', raw: JSON.stringify({ '@context': 'https://schema.org', '@type': 'Service' }, null, 2), error: null }] : [],
        social: [{ key: 'og:title', value: title }],
        hreflang: [],
        technical: { headers: { 'content-type': 'text/html; charset=utf-8' }, robotsTxt: domain + '/robots.txt', sitemap: domain + '/sitemap.xml', pagination: [] },
        content: {
          paragraphs: n ? 14 : 0, tables: 0, lists: n ? 1 : 0,
          mainText: n ? 'Example content only. This report is illustrative.' : 'Loading…',
          totalText: n ? 'Example content only.' : 'Loading… Our services'
        },
        rendering: n
          ? { likelyJsDependent: false, reasons: [] }
          : { likelyJsDependent: true, reasons: ['Empty app container (#root) in the source HTML', 'Very low word count in the source HTML (64 words)', 'No H1 in the source HTML'] }
      }
    };
  }

  function loadDemo() {
    isDemo = true;
    data = [sample(0), sample(1)];
    $('status').textContent = 'Example report loaded. No live websites were fetched.';
    render();
  }

  $('demo').addEventListener('click', loadDemo);

  // "Try the example report" link in the How to use it section.
  Array.prototype.forEach.call(document.querySelectorAll('[data-demo-link]'), function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault();
      loadDemo();
      $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  /* ---------- Exports ---------- */

  function download(content, ext, mime) {
    var url = URL.createObjectURL(new Blob([content], { type: mime }));
    var a = document.createElement('a');
    a.href = url;
    a.download = 'seo-comparison' + (isDemo ? '-example' : '') + '.' + ext;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  // Quote a CSV cell and neutralise spreadsheet formulas (=, +, -, @).
  function csvCell(value) {
    return '"' + fmt(value).replace(/^[\s]*[=+@-]/, "'$&").replace(/"/g, '""') + '"';
  }

  function exportJson() {
    download(JSON.stringify({ example: isDemo, generatedAt: new Date().toISOString(), results: data }, null, 2), 'json', 'application/json');
  }

  function exportMarkdown() {
    var md = '# SEO page comparison' + (isDemo ? ' (example)' : '') + '\n\n' + data.map(function (r, i) {
      var body = r.ok
        ? Object.keys(r.data).map(function (k) { return '### ' + k + '\n\n' + fmt(r.data[k]); }).join('\n\n')
        : r.error;
      return '## URL ' + (i + 1) + '\n\n' + body;
    }).join('\n\n');
    download(md, 'md', 'text/markdown');
  }

  function exportCsv() {
    var rows = [['Section', 'Element', 'First URL', 'Second URL']]
      .concat(overviewRows().map(function (r) { return ['Overview', r.name].concat(r.values); }))
      .concat(technicalRows().map(function (r) { return ['Technical', r.name].concat(r.values); }))
      .concat(contentRows().map(function (r) { return ['Content', r.name].concat(r.values); }));
    // Full element inventories, one row per element, as JSON in cells.
    Object.keys(LIST_KEYS).forEach(function (section) {
      var a = (page(0) && page(0)[LIST_KEYS[section]]) || [];
      var b = (page(1) && page(1)[LIST_KEYS[section]]) || [];
      for (var i = 0; i < Math.max(a.length, b.length); i++) rows.push([section, i + 1, a[i], b[i]]);
    });
    download(rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n'), 'csv', 'text/csv');
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-export]'), function (b) {
    b.addEventListener('click', function () {
      var type = b.getAttribute('data-export');
      if (type === 'json') exportJson();
      else if (type === 'md') exportMarkdown();
      else exportCsv();
    });
  });
})();
