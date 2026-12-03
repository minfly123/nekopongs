#!/usr/bin/env node
/**
 * Name        : NekoPoi Scraper
 * Author      : Cmnty
 * Type        : Scraper (Node.js ESM)
 * Base        : https://nekopoi.care
 * Description : Mengambil data beranda, rilis terbaru, pencarian, kategori,
 *               genre, daftar A-Z, jadwal, serta detail seri dan episode.
 * Saluran     : https://whatsapp.com/channel/0029VbCox0f17Emr10Bdlj0V
 */

import { pathToFileURL } from 'node:url';
import axios from 'axios';
import * as cheerio from 'cheerio';
import cloudscraper from 'cloudscraper';

export const NEKOPOI_BASE_URL = (process.env.NEKOPOI_BASE_URL || 'https://nekopoi.care').replace(/\/+$/, '');
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

export const NEKOPOI_CATEGORIES = [
  { slug: 'hentai', name: 'Hentai', url: `${NEKOPOI_BASE_URL}/category/hentai/`, description: 'Rilis hentai subtitle Indonesia terbaru' },
  { slug: '2d-animation', name: '2D Animation', url: `${NEKOPOI_BASE_URL}/category/2d-animation/`, description: 'Animasi 2D dewasa subtitle Indonesia' },
  { slug: '3d-hentai', name: '3D Hentai', url: `${NEKOPOI_BASE_URL}/category/3d-hentai/`, description: 'Animasi 3D dewasa subtitle Indonesia' },
  { slug: 'jav', name: 'JAV', url: `${NEKOPOI_BASE_URL}/category/jav/`, description: 'Koleksi JAV subtitle Indonesia' },
  { slug: 'jav-cosplay', name: 'JAV Cosplay', url: `${NEKOPOI_BASE_URL}/category/jav-cosplay/`, description: 'Koleksi JAV bertema cosplay subtitle Indonesia' },
  { slug: 'info', name: 'Info Terkini', url: `${NEKOPOI_BASE_URL}/category/info/`, description: 'Pengumuman dan informasi terbaru' },
];

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
  }
}

export class UpstreamError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
  }
}

export function isProtectionChallengeHtml(html) {
  if (!html) return false;
  const sample = String(html).slice(0, 12000).toLowerCase();
  const markers = [
    'just a moment...',
    'cf-browser-verification',
    'window._cf_chl_opt',
    '/cdn-cgi/challenge-platform/',
    'attention required! | cloudflare',
    'enable javascript and cookies to continue',
  ];
  if (markers.some((m) => sample.includes(m))) return true;
  return (
    (sample.includes('safeline') || sample.includes('chaitin')) &&
    (sample.includes('403') || sample.includes('blocked') || sample.includes('forbidden'))
  );
}

export function cleanText(value) {
  return String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractSlug(inputUrl) {
  if (!inputUrl) return '';
  try {
    const u = new URL(inputUrl, NEKOPOI_BASE_URL);
    const parts = u.pathname.split('/').filter(Boolean);
    return parts[parts.length - 1] || '';
  } catch {
    const parts = String(inputUrl).split('/').filter(Boolean);
    return parts[parts.length - 1] || '';
  }
}

export function validateNekopoiUrl(input, baseUrl = NEKOPOI_BASE_URL) {
  const raw = String(input ?? '').trim();
  if (!raw) throw new ValidationError('URL atau slug tidak boleh kosong');
  if (/[\r\n\0]/.test(raw)) throw new ValidationError('URL atau slug mengandung karakter tidak valid');

  let parsedBase;
  try {
    parsedBase = new URL(baseUrl);
  } catch {
    parsedBase = new URL(NEKOPOI_BASE_URL);
  }

  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(raw) && !/^https?:/i.test(raw)) {
    throw new ValidationError('Skema URL harus http atau https');
  }

  let resolved;
  if (/^https?:\/\//i.test(raw)) {
    try {
      resolved = new URL(raw);
    } catch {
      throw new ValidationError('Format URL tidak valid');
    }
  } else {
    resolved = new URL(raw.startsWith('/') ? raw : `/${raw}`, parsedBase.origin);
  }

  const host = resolved.hostname.toLowerCase();
  const baseHost = parsedBase.hostname.toLowerCase();
  if (!(host === baseHost || host.endsWith(`.${baseHost}`))) {
    throw new ValidationError(`Host tidak diizinkan, hanya domain ${baseHost} yang didukung`);
  }
  return resolved.toString();
}

export function extractBgUrl(styleAttr) {
  if (!styleAttr) return '';
  const match = String(styleAttr).match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/i);
  return match ? match[1].trim() : '';
}

export function bestSrcFromImg($img) {
  if (!$img || $img.length === 0) return '';
  const srcset = $img.attr('srcset') || $img.attr('data-srcset') || '';
  if (srcset) {
    const candidates = srcset
      .split(',')
      .map((entry) => {
        const parts = entry.trim().split(/\s+/);
        const widthMatch = (parts[1] || '').match(/^(\d+)w$/);
        return { url: parts[0] || '', width: widthMatch ? Number(widthMatch[1]) : 0 };
      })
      .filter((c) => c.url)
      .sort((a, b) => b.width - a.width);
    if (candidates[0]?.url) return candidates[0].url;
  }
  return ($img.attr('src') || $img.attr('data-src') || $img.attr('data-lazy-src') || '').trim();
}

export function parseViewsCount(text) {
  const digits = cleanText(text).replace(/[^\d]/g, '');
  if (!digits) return null;
  const num = Number(digits);
  return Number.isFinite(num) ? num : null;
}

export function normalizePage(page) {
  if (page === undefined || page === null || page === '') return 1;
  const num = Number(page);
  if (!Number.isInteger(num) || num < 1) {
    throw new ValidationError('Parameter page harus berupa bilangan bulat positif');
  }
  return num;
}

export function sanitizeSlugParam(value, label) {
  const cleaned = cleanText(value).replace(/^\/+|\/+$/g, '');
  if (!cleaned) throw new ValidationError(`Parameter ${label} wajib diisi`);
  if (!/^[a-zA-Z0-9._-]+$/.test(cleaned)) {
    throw new ValidationError(`Format ${label} tidak valid: ${cleaned}`);
  }
  return cleaned.toLowerCase();
}

export function stripNullValues(value) {
  if (Array.isArray(value)) {
    return value.filter((v) => v !== null && v !== undefined).map(stripNullValues);
  }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (val === null || val === undefined) continue;
      out[key] = stripNullValues(val);
    }
    return out;
  }
  return value;
}

export function parseSearchDescription(text) {
  const metadata = {};
  if (!text) return metadata;

  const keys = [
    'Original Title', 'Judul Asli', 'Parody', 'Parodi', 'Nuclear Code', 'Actress',
    'Producers', 'Produser', 'Duration', 'Durasi', 'Genre', 'Size', 'Ukuran',
  ];
  const keyMap = {
    'original title': 'originalTitle',
    'judul asli': 'originalTitle',
    parody: 'parody',
    parodi: 'parody',
    'nuclear code': 'nuclearCode',
    actress: 'actress',
    producers: 'producers',
    produser: 'producers',
    duration: 'duration',
    durasi: 'duration',
    genre: 'genres',
    size: 'size',
    ukuran: 'size',
  };

  const matches = [];
  for (const k of keys) {
    const regex = new RegExp(`(${k})\\s*:\\s*`, 'gi');
    let match;
    while ((match = regex.exec(text)) !== null) {
      matches.push({ key: k.toLowerCase(), index: match.index, length: match[0].length });
    }
  }
  matches.sort((a, b) => a.index - b.index);

  for (let i = 0; i < matches.length; i++) {
    const current = matches[i];
    const next = matches[i + 1];
    const start = current.index + current.length;
    let value = text.slice(start, next ? next.index : text.length).trim();
    if (!next) value = value.replace(/\s*\.\.\.\s*$/, '').trim();
    const normalizedKey = keyMap[current.key];
    if (normalizedKey && value) metadata[normalizedKey] = value;
  }
  return metadata;
}

export function parseTooltipHtml(tooltipHtml) {
  const emptyMeta = {
    japaneseTitle: '',
    producers: '',
    type: '',
    status: '',
    genres: [],
    duration: '',
    score: '',
    raw: {},
  };
  if (!tooltipHtml) return { image: '', title: '', metadata: emptyMeta };

  const normalizedHtml = String(tooltipHtml)
    .replace(/<p>\s*<b>/gi, '</p><p><b>')
    .replace(/<\/p>\s*<\/p>/gi, '</p>');
  const _$ = cheerio.load(normalizedHtml);

  const image = _$('.nk-tooltip-img, .nk-tooltip-body img, img').first().attr('src')?.trim() || '';
  const title = cleanText(_$('.nk-tooltip-card h2').first().text());

  const raw = {};
  _$('.nk-tooltip-detail b').each((_, bEl) => {
    const key = cleanText(_$(bEl).text()).replace(/:$/, '');
    const parentText = cleanText(_$(bEl).parent().text());
    let value = '';
    if (parentText.startsWith(key)) {
      value = parentText.slice(key.length).replace(/^:\s*/, '').trim();
    } else if (parentText.includes(':')) {
      value = parentText.split(':').slice(1).join(':').trim();
    }
    if (key && value) raw[key] = value;
  });

  if (Object.keys(raw).length === 0) {
    _$('.nk-tooltip-detail p').each((_, pEl) => {
      const pText = cleanText(_$(pEl).text());
      const idx = pText.indexOf(':');
      if (idx > 0) {
        const key = pText.slice(0, idx).trim();
        const val = pText.slice(idx + 1).trim();
        if (key && val) raw[key] = val;
      }
    });
  }

  const genresStr = raw['Genre'] || raw['Genres'] || '';
  const genres = genresStr ? genresStr.split(',').map((g) => g.trim()).filter(Boolean) : [];

  return {
    image,
    title,
    metadata: {
      japaneseTitle: raw['Nama Jepang'] || raw['Judul Jepang'] || raw['Original Title'] || '',
      producers: raw['Produser'] || raw['Producers'] || '',
      type: raw['Tipe'] || raw['Jenis'] || raw['Type'] || '',
      status: raw['Status'] || '',
      genres,
      duration: raw['Durasi'] || raw['Duration'] || '',
      score: raw['Skor'] || raw['Score'] || '',
      raw,
    },
  };
}

export function parsePagination($, fallbackPage = 1) {
  const nav = $('.nav-links, .pagination, .wp-pagenavi').first();
  if (nav.length === 0) {
    return { currentPage: fallbackPage, totalPages: fallbackPage, hasNext: false, hasPrev: fallbackPage > 1 };
  }

  const currentText = cleanText(nav.find('.current, .page-numbers.current').first().text());
  const currentPage = Number(currentText.replace(/[^\d]/g, '')) || fallbackPage;

  let maxPage = currentPage;
  nav.find('.page-numbers, a, span').each((_, el) => {
    const txt = cleanText($(el).text()).replace(/[.,]/g, '');
    if (/^\d+$/.test(txt)) {
      const n = Number(txt);
      if (n > maxPage) maxPage = n;
    }
  });

  const links = nav.find('a').toArray();
  const hasNext =
    nav.find('.next, a.next').length > 0 ||
    links.some((a) => /selanjutnya|next|›|»/i.test(cleanText($(a).text())));
  const hasPrev = currentPage > 1;

  return { currentPage, totalPages: Math.max(maxPage, currentPage), hasNext, hasPrev };
}

export function parseList($, options = {}) {
  const results = [];
  const root = options.scopeSelector ? $(options.scopeSelector) : $.root();

  const searchItems = root.find('.nk-search-item');
  if (searchItems.length > 0) {
    searchItems.each((_, el) => {
      const url = ($(el).attr('href') || '').trim();
      const title = cleanText($(el).find('h2').first().text());
      const image = extractBgUrl($(el).find('.nk-search-thumb').attr('style'));
      const excerpt = cleanText($(el).find('.nk-search-desc').text());
      const metadata = parseSearchDescription(excerpt);

      const genres = [];
      $(el)
        .find('.nk-search-genres a')
        .each((__, aEl) => {
          const g = cleanText($(aEl).text());
          if (g) genres.push(g);
        });
      if (genres.length === 0) {
        const rawGenreText = cleanText($(el).find('.nk-search-genres').text()) || metadata.genres || '';
        if (rawGenreText) {
          genres.push(...rawGenreText.split(',').map((g) => g.trim()).filter(Boolean));
        }
      }

      if (url && title) {
        results.push({
          type: 'search_result',
          title,
          slug: extractSlug(url),
          url,
          image,
          cover: image,
          date: '',
          excerpt,
          genres,
          metadata: { ...metadata },
        });
      }
    });
    return results;
  }

  const postCardSelector =
    !options.scopeSelector && $('#nk-episode-grid .nk-post-card').length > 0
      ? '#nk-episode-grid .nk-post-card'
      : '.nk-post-card';
  const postCards = options.scopeSelector ? root.find('.nk-post-card') : $(postCardSelector);
  if (postCards.length > 0) {
    postCards.each((_, el) => {
      const titleEl = $(el).find('h2 a, h3 a').first();
      const title = cleanText(titleEl.text());
      const url = (titleEl.attr('href') || '').trim();
      const image = extractBgUrl($(el).find('.nk-thumb-crop').attr('style'));

      const date = cleanText($(el).find('.nk-post-meta > span').first().text());
      const seriesAnchor = $(el).find('.nk-post-meta a[href*="/hentai/"], .nk-post-meta span a').first();
      const seriesUrl = (seriesAnchor.attr('href') || '').trim();
      const seriesTitle = cleanText(seriesAnchor.text());

      if (url && title) {
        results.push({
          type: 'latest_upload',
          title,
          slug: extractSlug(url),
          url,
          image,
          cover: image,
          date,
          ...(seriesUrl
            ? {
                series: {
                  title: seriesTitle || extractSlug(seriesUrl),
                  url: seriesUrl,
                  slug: extractSlug(seriesUrl),
                },
              }
            : {}),
          excerpt: '',
          genres: [],
          metadata: {},
        });
      }
    });
    return results;
  }

  const seriesLinks = root.find('.nk-series-link');
  if (seriesLinks.length > 0) {
    seriesLinks.each((_, el) => {
      const url = ($(el).attr('href') || '').trim();
      const title = cleanText($(el).find('.title').text() || $(el).text());
      const style = $(el).find('.nk-hentai-thumb, .nk-grid-thumb').attr('style');
      const relId = Number($(el).attr('rel') || '') || null;
      const tooltipParsed = parseTooltipHtml($(el).attr('original-title') || '');
      const image = extractBgUrl(style) || tooltipParsed.image;

      if (url && title) {
        results.push({
          type: 'series_grid',
          title: tooltipParsed.title || title,
          slug: extractSlug(url),
          url,
          ...(relId ? { id: relId } : {}),
          image,
          cover: image,
          date: '',
          excerpt: '',
          genres: tooltipParsed.metadata.genres,
          metadata: { ...tooltipParsed.metadata },
        });
      }
    });
    return results;
  }

  root.find('article, .eropost, .result-item, .post-item, .box, .result').each((_, el) => {
    const titleEl = $(el).find('h2 a, h3 a, .title a, a.title, .entry-title a').first();
    const title = cleanText(titleEl.text());
    const url = (titleEl.attr('href') || '').trim();
    const image = bestSrcFromImg($(el).find('img').first());
    const excerpt = cleanText($(el).find('.entry-summary, .excerpt, p').first().text());
    if (url && title) {
      results.push({
        type: 'generic_post',
        title,
        slug: extractSlug(url),
        url,
        image,
        cover: image,
        date: '',
        excerpt,
        genres: [],
        metadata: {},
      });
    }
  });

  return results;
}

function parseTooltipSeriesAnchor($, el) {
  const $a = $(el);
  const url = ($a.attr('href') || '').trim();
  const textTitle = cleanText($a.text());
  if (!url || !textTitle) return null;

  const relRaw = $a.attr('rel');
  const id = relRaw && /^\d+$/.test(relRaw) ? Number(relRaw) : null;
  const tooltip = parseTooltipHtml($a.attr('original-title') || '');
  const tooltipTitle = cleanText($a.attr('title'));

  return {
    ...(id ? { id } : {}),
    title: textTitle,
    slug: extractSlug(url),
    url,
    image: tooltip.image,
    cover: tooltip.image,
    ...(tooltipTitle ? { tooltipTitle } : {}),
    metadata: tooltip.metadata,
  };
}

export function parseHome($, page = 1) {
  const recommended = [];
  $('.nk-recommended .nk-series-link').each((_, el) => {
    const item = parseTooltipSeriesAnchor($, el);
    if (item && !recommended.some((x) => x.url === item.url)) recommended.push(item);
  });

  const newHentai = [];
  $('.nk-hentai-grid .nk-series-link').each((_, el) => {
    const item = parseTooltipSeriesAnchor($, el);
    if (item && !newHentai.some((x) => x.url === item.url)) newHentai.push(item);
  });

  const latestResults =
    $('#nk-episode-grid .nk-post-card').length > 0
      ? parseList($, { scopeSelector: '#nk-episode-grid' })
      : parseList($);
  const pagination = parsePagination($, page);

  const announcements = [];
  const pushAnnouncementCard = (el) => {
    const titleEl = $(el).find('h2 a, h3 a').first();
    const title = cleanText(titleEl.text());
    const url = (titleEl.attr('href') || '').trim();
    const image = extractBgUrl($(el).find('.nk-thumb-crop').attr('style'));
    const date = cleanText($(el).find('.nk-post-meta span').first().text());
    if (title && url && !announcements.some((a) => a.url === url)) {
      announcements.push({
        type: 'latest_upload',
        title,
        slug: extractSlug(url),
        url,
        image,
        cover: image,
        date,
        excerpt: '',
        genres: [],
        metadata: {},
      });
    }
  };

  $('.nk-section-header').each((_, headerEl) => {
    if (/info\s*terkini/i.test(cleanText($(headerEl).text()))) {
      $(headerEl)
        .nextUntil('.nk-section-header, .nk-jav-grid, #nk-episode-grid')
        .each((__, sib) => {
          if ($(sib).hasClass('nk-post-card')) {
            pushAnnouncementCard(sib);
          } else {
            $(sib)
              .find('.nk-post-card')
              .each((___, card) => pushAnnouncementCard(card));
          }
        });
    }
  });

  if (announcements.length === 0) {
    $('.nk-sidebar-optional .nk-post-card').each((_, el) => pushAnnouncementCard(el));
  }

  const latestJav = [];
  $('.nk-jav-grid li').each((_, el) => {
    const thumb = $(el).find('.nk-grid-thumb').first();
    const link = $(el).find('a').first();
    const url = (link.attr('href') || '').trim();
    const title = cleanText(link.attr('title') || link.text());
    const image = extractBgUrl(thumb.attr('style'));
    if (url && title) {
      latestJav.push({ title, slug: extractSlug(url), url, image, cover: image });
    }
  });

  return {
    recommended,
    newHentai,
    latestEpisodes: {
      page: pagination.currentPage,
      totalPages: pagination.totalPages,
      hasNext: pagination.hasNext,
      hasPrev: pagination.hasPrev,
      count: latestResults.length,
      results: latestResults,
    },
    announcements,
    latestJav,
  };
}

export function parseGenres($) {
  const genres = [];
  const elements = $('.nk-genre-list a, .genre-list a, .genres a, ul.genres li a, .tagcloud a, a[href*="/genres/"]');
  elements.each((_, el) => {
    const name = cleanText($(el).text());
    const href = ($(el).attr('href') || '').trim();
    if (name && href && href.includes('/genres/')) {
      const slug = extractSlug(href);
      if (slug && !genres.some((g) => g.slug === slug)) {
        genres.push({
          name,
          slug,
          url: href,
          title: cleanText($(el).attr('title')) || `Genre ${name}`,
        });
      }
    }
  });
  return genres;
}

export function parseAzList($) {
  const items = [];
  const letterSet = new Set();

  if ($('.nk-az-group').length > 0) {
    $('.nk-az-group').each((_, group) => {
      const letter = cleanText($(group).find('.nk-az-letter').first().text()).toUpperCase();
      if (letter) letterSet.add(letter);

      $(group)
        .find('.nk-az-item a')
        .each((__, aEl) => {
          const item = parseTooltipSeriesAnchor($, aEl);
          if (item) {
            item.letter = letter || item.title.charAt(0).toUpperCase();
            items.push(item);
          }
        });
    });
  } else {
    $('.nk-az-item a').each((_, aEl) => {
      const item = parseTooltipSeriesAnchor($, aEl);
      if (item) {
        const ch = item.title.charAt(0).toUpperCase();
        item.letter = /^[A-Z]$/.test(ch) ? ch : '#';
        letterSet.add(item.letter);
        items.push(item);
      }
    });
  }

  return { letters: Array.from(letterSet), items };
}

export function parseSchedule($) {
  const schedule = [];
  $('.coming_soon').each((_, el) => {
    const titleLink = $(el).find('a.title').first();
    const title = cleanText(titleLink.text() || $(el).find('.title').text());
    const episode = cleanText($(el).find('.episode').text()).replace(/[()]/g, '');
    const image = bestSrcFromImg($(el).find('img').first());
    const infoText = $(el).find('h2').last().text().trim();

    let producer = '';
    const prodMatch = infoText.match(/Producer\s*\/\s*Label\s*:\s*([^\n\r]+)/i);
    if (prodMatch) producer = cleanText(prodMatch[1]);

    let releaseDate = cleanText($(el).find('.release_date').text());
    if (!releaseDate) {
      const relMatch = infoText.match(/Tanggal\s*Release\s*:\s*([^\n\r]+)/i);
      if (relMatch) releaseDate = cleanText(relMatch[1]);
    }

    let subIndo = '';
    const subMatch = infoText.match(/Sub\s*Indo\s*:\s*([^\n\r]+)/i);
    if (subMatch) subIndo = cleanText(subMatch[1]);

    const rawTitleHref = (titleLink.attr('href') || '').trim();
    const subAnchorHref = ($(el).find('h2').last().find('a').attr('href') || '').trim();
    const resolvedHref =
      subAnchorHref && subAnchorHref !== '#'
        ? subAnchorHref
        : rawTitleHref && rawTitleHref !== '#'
          ? rawTitleHref
          : null;
    const isReleased = Boolean(resolvedHref) && $(el).find('del').length === 0;

    if (title) {
      schedule.push({
        title,
        episode,
        image,
        cover: image,
        producer,
        releaseDate,
        subIndo,
        ...(resolvedHref ? { url: resolvedHref } : {}),
        isReleased,
      });
    }
  });
  return schedule;
}

function extractPostId($) {
  const bodyClass = $('body').attr('class') || '';
  const bodyMatch = bodyClass.match(/\bpostid-(\d+)\b/);
  if (bodyMatch) return Number(bodyMatch[1]);

  const shortlink = $('link[rel="shortlink"]').attr('href') || '';
  const shortMatch = shortlink.match(/[?&]p=(\d+)/);
  return shortMatch ? Number(shortMatch[1]) : null;
}

function parseSizeBreakdown(rawSize) {
  const sizes = {};
  if (!rawSize) return sizes;
  for (const part of String(rawSize).split('|')) {
    const match = cleanText(part).match(/^(\d+p?)\s*:\s*(.+)$/i);
    if (match) sizes[match[1].toUpperCase()] = match[2].trim();
  }
  return sizes;
}

export function parseDetail($, resolvedUrl) {
  const canonical = $('link[rel="canonical"]').attr('href')?.trim() || resolvedUrl;
  const id = extractPostId($);
  const h1Title =
    cleanText($('.nk-post-header h1, h1.entry-title, h1.title').first().text()) ||
    cleanText($('h1').first().text()) ||
    cleanText($('h2').first().text());

  const isSeries =
    $('.nk-episode-grid, .nk-series-detail, .nk-series-meta-list').length > 0 ||
    /\/hentai\/[^/]+\/?$/i.test(canonical);

  if (isSeries) {
    const seriesTitle = cleanText($('.nk-series-synopsis b').first().text()) || h1Title;
    const poster = extractBgUrl($('.nk-series-poster').attr('style'));
    const synopsis = cleanText($('.nk-series-synopsis p').text());
    const views = cleanText($('.nk-views-count').first().text());
    const viewsCount = parseViewsCount(views);

    const latestEpLabel = cleanText($('.nk-latest-episode .latestepisode').text());
    const latestEpUrl = ($('.nk-latest-episode .latestnow a').attr('href') || '').trim();
    const latestEpisode = latestEpUrl
      ? { label: latestEpLabel || 'Terbaru', url: latestEpUrl, slug: extractSlug(latestEpUrl) }
      : null;

    const metadata = {};
    const genres = [];
    $('.nk-series-meta-list li').each((_, el) => {
      const text = cleanText($(el).text());
      const colonIdx = text.indexOf(':');
      if (colonIdx > 0) {
        const key = text.slice(0, colonIdx).trim();
        const value = text.slice(colonIdx + 1).trim();
        if (key && value) metadata[key] = value;
      }
      $(el)
        .find('a[href*="/genres/"]')
        .each((__, aEl) => {
          const gUrl = ($(aEl).attr('href') || '').trim();
          const gName = cleanText($(aEl).text());
          if (gUrl && gName) {
            const gSlug = extractSlug(gUrl);
            if (!genres.some((g) => g.slug === gSlug)) {
              genres.push({ name: gName, slug: gSlug, url: gUrl, title: `Genre ${gName}` });
            }
          }
        });
    });

    const episodes = [];
    $('.nk-episode-grid li a, .nk-episode-card').each((i, el) => {
      const epUrl = ($(el).attr('href') || '').trim();
      const epTitle = cleanText($(el).find('.nk-episode-card-title').text());
      const epBadge = cleanText($(el).find('.nk-episode-badge').text());
      const epDate = cleanText($(el).find('.nk-episode-card-date').text());
      const epImage = extractBgUrl($(el).find('.nk-episode-card-thumb').attr('style'));

      if (epUrl && !episodes.some((e) => e.url === epUrl)) {
        episodes.push({
          title: epTitle || epBadge || `Episode ${i + 1}`,
          badge: epBadge,
          slug: extractSlug(epUrl),
          url: epUrl,
          date: epDate,
          image: epImage,
        });
      }
    });

    return {
      type: 'series',
      ...(id !== null ? { id } : {}),
      title: seriesTitle,
      slug: extractSlug(canonical),
      url: canonical,
      poster,
      image: poster,
      cover: poster,
      views,
      ...(viewsCount !== null ? { viewsCount } : {}),
      synopsis,
      ...(latestEpisode ? { latestEpisode } : {}),
      genres,
      metadata,
      japaneseTitle: metadata['Judul Jepang'] || metadata['Japanese'] || '',
      seriesType: metadata['Jenis'] || metadata['Tipe'] || metadata['Type'] || '',
      totalEpisodes: metadata['Episode'] || metadata['Episodes'] || '',
      status: metadata['Status'] || '',
      aired: metadata['Tayang'] || metadata['Aired'] || '',
      producers: metadata['Produser'] || metadata['Producers'] || '',
      duration: metadata['Durasi'] || metadata['Duration'] || '',
      score: metadata['Skor'] || metadata['Score'] || '',
      episodesCount: episodes.length,
      episodes,
    };
  }

  const title = h1Title;
  const views = cleanText($('.nk-post-header-meta .dashicons-visibility').parent().text());
  const viewsCount = parseViewsCount(views);
  const date = cleanText($('.nk-post-header-meta .dashicons-calendar-alt').parent().text());
  const image = bestSrcFromImg($('.nk-featured-img img').first());

  const metadata = {};
  const synopsisParts = [];
  let inSynopsis = false;

  $('.konten p, .content p, .entry-content p').each((_, el) => {
    const text = cleanText($(el).text());
    if (!text) return;

    if (/^sinopsis$/i.test(text)) {
      inSynopsis = true;
      return;
    }

    const colonIdx = text.indexOf(':');
    const keyPart = colonIdx > 0 ? text.slice(0, colonIdx).trim() : '';
    const looksLikeMeta =
      colonIdx > 0 &&
      keyPart.length > 0 &&
      keyPart.length <= 32 &&
      /^(genre|anime|original\s*title|judul\s*asli|parody|parodi|nuclear\s*code|actress|producers?|produser|duration|durasi|size|ukuran|catatan|note|rilis|release|cast|code)/i.test(
        keyPart,
      );

    if (looksLikeMeta || (colonIdx > 0 && $(el).find('strong, b').length > 0 && keyPart.length <= 24)) {
      inSynopsis = false;
      const value = text.slice(colonIdx + 1).trim();
      if (value) metadata[keyPart] = value;
      return;
    }

    if (inSynopsis) {
      synopsisParts.push(text);
    } else if (!synopsisParts.length && text.length > 30 && !/^catatan/i.test(text)) {
      synopsisParts.push(text);
    }
  });

  let note = cleanText(metadata['Catatan'] || metadata['Note']);
  $('.konten h3, .content h3, .entry-content h3').each((_, el) => {
    const h3Text = cleanText($(el).text());
    if (!h3Text) return;
    if (/^catatan\s*:/i.test(h3Text)) {
      if (!note) note = h3Text.replace(/^catatan\s*:\s*/i, '').trim();
    } else if (synopsisParts.length === 0 && h3Text.length > 20) {
      synopsisParts.push(h3Text);
    }
  });

  const synopsis = synopsisParts.join(' ');
  const genresRaw = metadata['Genre'] || metadata['Genres'] || '';
  const genres = genresRaw ? genresRaw.split(',').map((g) => g.trim()).filter(Boolean) : [];

  const streams = [];
  const tabLabels = new Map();
  $('#nk-player .list a[href^="#"]').each((_, aEl) => {
    const idKey = ($(aEl).attr('href') || '').trim().replace(/^#/, '');
    const label = cleanText($(aEl).text());
    if (idKey && label) tabLabels.set(idKey, label);
  });

  const playerFrames = $('#nk-player .nk-player-frame iframe');
  if (playerFrames.length > 0) {
    playerFrames.each((i, el) => {
      const src = ($(el).attr('src') || $(el).attr('data-src') || '').trim();
      if (!src) return;
      const frameId = ($(el).parent().attr('id') || '').trim();
      streams.push({
        server: tabLabels.get(frameId) || `Server ${i + 1}`,
        targetId: frameId || `stream-${i + 1}`,
        url: src,
      });
    });
  } else {
    $('iframe').each((i, el) => {
      const src = ($(el).attr('src') || $(el).attr('data-src') || '').trim();
      if (!src || /discord\.com|chatango|googletagmanager|doubleclick/i.test(src)) return;
      streams.push({ server: `Server ${i + 1}`, targetId: `stream-${i + 1}`, url: src });
    });
  }

  const downloads = [];
  $('.nk-download-box .nk-download-row, .download-box .download-row').each((_, el) => {
    const name = cleanText($(el).find('.nk-download-name, .download-name').text());
    const qualityMatch = name.match(/\[(\d+p|HD|SD|MP4|MKV)\]/i);
    const quality = qualityMatch ? qualityMatch[1].toUpperCase() : '';
    const links = [];
    $(el)
      .find('a')
      .each((__, aEl) => {
        const host = cleanText($(aEl).text());
        const href = ($(aEl).attr('href') || '').trim();
        if (href) links.push({ host: host || 'Mirror', url: href });
      });
    if (name && links.length > 0) downloads.push({ name, quality, links });
  });

  const seriesAnchor = $('a.nk-player-series').first();
  const seriesUrl = (seriesAnchor.attr('href') || '').trim();
  const series = seriesUrl
    ? {
        title: cleanText(seriesAnchor.find('.nk-player-series-title').text()) || extractSlug(seriesUrl),
        url: seriesUrl,
        slug: extractSlug(seriesUrl),
        image: extractBgUrl(seriesAnchor.find('.nk-player-series-thumb').attr('style')),
      }
    : null;

  const prevAnchor = $('.nk-episode-nav .nk-episode-prev').first();
  const nextAnchor = $('.nk-episode-nav .nk-episode-next').first();
  const prevUrl = (prevAnchor.attr('href') || '').trim();
  const nextUrl = (nextAnchor.attr('href') || '').trim();

  const navigation = {};
  if (prevUrl) navigation.prev = { title: cleanText(prevAnchor.text()), url: prevUrl, slug: extractSlug(prevUrl) };
  if (nextUrl) navigation.next = { title: cleanText(nextAnchor.text()), url: nextUrl, slug: extractSlug(nextUrl) };

  const relatedEpisodes = [];
  $('.nk-related-list--info li').each((_, el) => {
    const a = $(el).find('h2 a').first();
    const rUrl = (a.attr('href') || '').trim();
    const rTitle = cleanText(a.text());
    const rImg = extractBgUrl($(el).find('.ltd').attr('style'));
    if (rUrl && rTitle) {
      relatedEpisodes.push({ title: rTitle, slug: extractSlug(rUrl), url: rUrl, image: rImg });
    }
  });

  const relatedHentai = [];
  $('.nk-related-section .nk-series-link').each((_, el) => {
    const item = parseTooltipSeriesAnchor($, el);
    if (item && !relatedHentai.some((x) => x.url === item.url)) relatedHentai.push(item);
  });

  const sizeRaw = metadata['Size'] || metadata['Ukuran'] || '';

  return {
    type: 'episode',
    ...(id !== null ? { id } : {}),
    title,
    slug: extractSlug(canonical),
    url: canonical,
    image,
    cover: image,
    views,
    ...(viewsCount !== null ? { viewsCount } : {}),
    date,
    synopsis,
    ...(series ? { series } : {}),
    navigation,
    genres,
    animeLabel: metadata['Anime'] || '',
    originalTitle: metadata['Original Title'] || metadata['Judul Asli'] || '',
    parody: metadata['Parody'] || metadata['Parodi'] || '',
    nuclearCode: metadata['Nuclear Code'] || '',
    actress: metadata['Actress'] || '',
    note,
    producers: metadata['Producers'] || metadata['Produser'] || '',
    duration: metadata['Duration'] || metadata['Durasi'] || '',
    sizes: parseSizeBreakdown(sizeRaw),
    metadata,
    streams,
    downloads,
    relatedEpisodes,
    relatedHentai,
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class NekopoiClient {
  constructor(config = {}) {
    this.baseUrl = (config.baseUrl || NEKOPOI_BASE_URL).replace(/\/+$/, '');
    this.delayMs = config.delayMs ?? 120;
    this.timeoutMs = config.timeout ?? 20_000;
    this.retries = config.retries ?? 2;
    this.cacheTtlMs = config.cacheTtlMs ?? 0;
    this.cacheMaxEntries = config.cacheMaxEntries ?? 300;
    this.proxyUrl = cleanText(config.proxyUrl ?? process.env.NEKOPOI_PROXY_URL ?? '');
    this.cookie = cleanText(config.cookie ?? process.env.NEKOPOI_COOKIE ?? '');
    this.userAgent = config.userAgent || DEFAULT_UA;
    this.customHeaders = { ...(config.headers || {}) };
    this.cache = new Map();
    this.inflight = new Map();
    this.lastRequestAt = 0;
  }

  resolveUrl(urlPath) {
    return validateNekopoiUrl(urlPath, this.baseUrl);
  }

  buildHeaders(referer) {
    const headers = {
      'User-Agent': this.userAgent,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
      ...this.customHeaders,
    };
    if (this.cookie) headers.Cookie = this.cookie;
    if (referer) headers.Referer = referer;
    return headers;
  }

  async waitRateLimit() {
    if (this.delayMs <= 0) return;
    const elapsed = Date.now() - this.lastRequestAt;
    if (elapsed < this.delayMs) await sleep(this.delayMs - elapsed);
    this.lastRequestAt = Date.now();
  }

  async requestViaCloudscraper(url, referer) {
    const res = await cloudscraper.get({
      uri: url,
      headers: this.buildHeaders(referer),
      timeout: this.timeoutMs,
      followAllRedirects: true,
      resolveWithFullResponse: true,
      simple: false,
      ...(this.proxyUrl ? { proxy: this.proxyUrl } : {}),
    });
    return {
      status: res.statusCode,
      html: typeof res.body === 'string' ? res.body : String(res.body ?? ''),
      finalUrl: res.request?.uri?.href || url,
    };
  }

  async fetchRawHtml(urlPath) {
    const targetUrl = validateNekopoiUrl(urlPath, this.baseUrl);
    const referer = `${this.baseUrl}/`;
    let lastErr = null;
    let blocked = false;
    let rateLimited = false;

    for (let attempt = 0; attempt <= this.retries; attempt++) {
      await this.waitRateLimit();

      try {
        const res = await this.requestViaCloudscraper(targetUrl, referer);

        if (res.status === 404) {
          throw new UpstreamError(`Halaman tidak ditemukan: ${targetUrl}`, 404);
        }
        if (res.status === 429) {
          rateLimited = true;
          await sleep(700 * (attempt + 1));
          continue;
        }
        if (res.status === 403 || isProtectionChallengeHtml(res.html)) {
          blocked = true;
          await sleep(500 * (attempt + 1));
          continue;
        }
        if (res.status >= 500) {
          lastErr = new UpstreamError(`Server mengembalikan HTTP ${res.status}`, 502);
          continue;
        }
        if (!res.html.trim()) {
          lastErr = new UpstreamError('Respon HTML kosong', 502);
          continue;
        }
        return { html: res.html, finalUrl: res.finalUrl };
      } catch (err) {
        if (err instanceof UpstreamError && err.status === 404) throw err;
        if (err?.statusCode === 403 || err?.name === 'CaptchaError' || err?.name === 'CloudflareError') {
          blocked = true;
        } else {
          lastErr = err instanceof Error ? err : new Error(String(err));
        }
        await sleep(400 * (attempt + 1));
      }
    }

    if (rateLimited && !blocked) {
      throw new UpstreamError('Rate limit tercapai, coba lagi beberapa saat', 429);
    }
    if (blocked) {
      throw new UpstreamError('Akses ditolak oleh proteksi situs (HTTP 403)', 502);
    }
    if (lastErr instanceof UpstreamError) throw lastErr;
    throw new UpstreamError(`Gagal terhubung: ${lastErr?.message || 'Network error'}`, 502);
  }

  async cached(cacheKey, loader, opts = {}) {
    if (this.cacheTtlMs <= 0) return loader();

    if (!opts.fresh) {
      const hit = this.cache.get(cacheKey);
      if (hit && hit.expiresAt > Date.now()) return hit.value;
      if (hit) this.cache.delete(cacheKey);

      const pending = this.inflight.get(cacheKey);
      if (pending) return pending;
    }

    const work = loader()
      .then((value) => {
        if (this.cache.size >= this.cacheMaxEntries) {
          const oldestKey = this.cache.keys().next().value;
          if (oldestKey) this.cache.delete(oldestKey);
        }
        this.cache.set(cacheKey, { value, expiresAt: Date.now() + this.cacheTtlMs });
        return value;
      })
      .finally(() => {
        this.inflight.delete(cacheKey);
      });

    if (!opts.fresh) this.inflight.set(cacheKey, work);
    return work;
  }

  async getPage(urlPath, opts = {}) {
    const { html, finalUrl } = await this.fetchRawHtml(urlPath, opts);
    return { $: cheerio.load(html), finalUrl };
  }

  paged($, page, extra = {}) {
    const results = parseList($);
    const pagination = parsePagination($, page);
    return {
      ...extra,
      page: pagination.currentPage,
      totalPages: pagination.totalPages,
      hasNext: pagination.hasNext,
      hasPrev: pagination.hasPrev,
      count: results.length,
      results,
    };
  }

  getCategories() {
    return NEKOPOI_CATEGORIES.map((c) => ({ ...c }));
  }

  async getHome(page = 1, opts = {}) {
    const p = normalizePage(page);
    return this.cached(
      `home:${p}`,
      async () => {
        const { $ } = await this.getPage(p > 1 ? `/page/${p}/` : '/', opts);
        return parseHome($, p);
      },
      opts,
    );
  }

  async getLatest(page = 1, opts = {}) {
    const p = normalizePage(page);
    return this.cached(
      `latest:${p}`,
      async () => {
        const { $ } = await this.getPage(p > 1 ? `/page/${p}/` : '/', opts);
        const results =
          $('#nk-episode-grid .nk-post-card').length > 0
            ? parseList($, { scopeSelector: '#nk-episode-grid' })
            : parseList($);
        const pagination = parsePagination($, p);
        return {
          page: pagination.currentPage,
          totalPages: pagination.totalPages,
          hasNext: pagination.hasNext,
          hasPrev: pagination.hasPrev,
          count: results.length,
          results,
        };
      },
      opts,
    );
  }

  async search(query, page = 1, opts = {}) {
    const q = cleanText(query);
    if (!q) throw new ValidationError('Kata kunci pencarian wajib diisi');
    const p = normalizePage(page);

    return this.cached(
      `search:${q.toLowerCase()}:${p}`,
      async () => {
        const primaryPath =
          p > 1 ? `/search/${encodeURIComponent(q)}/page/${p}/` : `/search/${encodeURIComponent(q)}/`;
        try {
          const { $ } = await this.getPage(primaryPath, opts);
          return this.paged($, p, { query: q });
        } catch (err) {
          if (err instanceof UpstreamError && err.status !== 404 && err.status !== 502) throw err;
          const fallbackPath = p > 1 ? `/page/${p}/?s=${encodeURIComponent(q)}` : `/?s=${encodeURIComponent(q)}`;
          const { $ } = await this.getPage(fallbackPath, opts);
          return this.paged($, p, { query: q });
        }
      },
      opts,
    );
  }

  async getCategory(category, page = 1, opts = {}) {
    const slug = sanitizeSlugParam(category, 'category');
    const p = normalizePage(page);
    return this.cached(
      `category:${slug}:${p}`,
      async () => {
        const { $ } = await this.getPage(p > 1 ? `/category/${slug}/page/${p}/` : `/category/${slug}/`, opts);
        return this.paged($, p, { category: slug });
      },
      opts,
    );
  }

  async getInfo(page = 1, opts = {}) {
    return this.getCategory('info', page, opts);
  }

  async getGenres(filter, opts = {}) {
    const all = await this.cached(
      'genres:all',
      async () => {
        const { $ } = await this.getPage('/genre-list/', opts);
        return parseGenres($);
      },
      opts,
    );
    const q = cleanText(filter).toLowerCase();
    const genres = q ? all.filter((g) => g.name.toLowerCase().includes(q) || g.slug.includes(q)) : all;
    return { total: all.length, count: genres.length, genres };
  }

  async getByGenre(genre, page = 1, opts = {}) {
    const slug = sanitizeSlugParam(genre, 'genre');
    const p = normalizePage(page);
    return this.cached(
      `genre:${slug}:${p}`,
      async () => {
        const { $ } = await this.getPage(p > 1 ? `/genres/${slug}/page/${p}/` : `/genres/${slug}/`, opts);
        return this.paged($, p, { genre: slug });
      },
      opts,
    );
  }

  async getDirectory(kind, filter = {}, opts = {}) {
    const data = await this.cached(
      `dir:${kind}`,
      async () => {
        const { $ } = await this.getPage(`/${kind}/`, opts);
        return parseAzList($);
      },
      opts,
    );

    const letterFilter = cleanText(filter.letter).toUpperCase();
    const q = cleanText(filter.q).toLowerCase();

    let results = data.items;
    if (letterFilter) {
      results = results.filter((item) => (item.letter || '').toUpperCase() === letterFilter);
    }
    if (q) {
      results = results.filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          item.slug.includes(q) ||
          item.metadata.japaneseTitle.toLowerCase().includes(q),
      );
    }
    return { total: data.items.length, count: results.length, letters: data.letters, results };
  }

  async getHentaiList(filter = {}, opts = {}) {
    return this.getDirectory('hentai-list', filter, opts);
  }

  async getJavList(filter = {}, opts = {}) {
    return this.getDirectory('jav-list', filter, opts);
  }

  async getSchedule(filter = {}, opts = {}) {
    const all = await this.cached(
      'schedule',
      async () => {
        const { $ } = await this.getPage('/jadwal-new-hentai/', opts);
        return parseSchedule($);
      },
      opts,
    );

    const prod = cleanText(filter.producer).toLowerCase();
    const status = filter.status || 'all';

    let schedule = all;
    if (prod) schedule = schedule.filter((item) => item.producer.toLowerCase().includes(prod));
    if (status === 'upcoming') schedule = schedule.filter((item) => !item.isReleased);
    else if (status === 'released') schedule = schedule.filter((item) => item.isReleased);

    return { total: all.length, count: schedule.length, schedule };
  }

  async getDetail(urlPath, opts = {}) {
    const target = validateNekopoiUrl(urlPath, this.baseUrl);
    return this.cached(
      `detail:${target}`,
      async () => {
        const { $, finalUrl } = await this.getPage(target, opts);
        return parseDetail($, finalUrl);
      },
      opts,
    );
  }

  async getSeries(slugOrUrl, opts = {}) {
    const raw = cleanText(slugOrUrl);
    if (!raw) throw new ValidationError('Slug atau URL seri wajib diisi');
    const target =
      /^https?:\/\//i.test(raw) || raw.startsWith('/') || raw.startsWith('hentai/') ? raw : `/hentai/${raw}/`;
    return this.getDetail(target, opts);
  }

  async getEpisode(slugOrUrl, opts = {}) {
    const raw = cleanText(slugOrUrl);
    if (!raw) throw new ValidationError('Slug atau URL episode wajib diisi');
    return this.getDetail(raw, opts);
  }

  async getRandom() {
    const { $, finalUrl } = await this.getPage('/random', { fresh: true });
    return parseDetail($, finalUrl);
  }
}

export const NekopoiScraper = NekopoiClient;
export default NekopoiClient;

export function parseCliArgs(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const fresh = flags.has('--fresh');
  const positional = argv.filter((a) => !a.startsWith('--'));
  const cmd = (positional[0] || '').toLowerCase();

  if (!cmd || cmd === 'help' || cmd === '-h' || flags.has('--help')) {
    return { command: 'help' };
  }

  const page = Number(positional[1]) || 1;

  switch (cmd) {
    case 'home':
    case 'latest':
    case 'info':
      return { command: cmd, page, fresh };
    case 'search': {
      const rest = positional.slice(1);
      if (rest.length === 0) throw new ValidationError('Masukkan kata kunci pencarian');
      const lastNum = Number(rest[rest.length - 1]);
      if (rest.length > 1 && Number.isInteger(lastNum) && lastNum >= 1) {
        return { command: 'search', query: rest.slice(0, -1).join(' '), page: lastNum, fresh };
      }
      return { command: 'search', query: rest.join(' '), page: 1, fresh };
    }
    case 'categories':
    case 'random':
      return { command: cmd };
    case 'category':
      if (!positional[1]) throw new ValidationError('Masukkan slug kategori, contoh: hentai, 3d-hentai, jav');
      return { command: 'category', category: positional[1], page: Number(positional[2]) || 1, fresh };
    case 'genres':
      return { command: 'genres', filter: positional[1], fresh };
    case 'genre':
      if (!positional[1]) throw new ValidationError('Masukkan slug genre, contoh: action, uncensored');
      return { command: 'genre', genre: positional[1], page: Number(positional[2]) || 1, fresh };
    case 'hentai-list':
    case 'jav-list':
      return { command: cmd, letter: positional[1], q: positional[2], fresh };
    case 'schedule':
      return { command: 'schedule', producer: positional[1], status: 'all', fresh };
    case 'detail':
    case 'series':
    case 'episode':
      if (!positional[1]) throw new ValidationError('Masukkan slug atau URL');
      return { command: cmd, target: positional[1], fresh };
    default:
      throw new ValidationError(`Perintah "${cmd}" tidak dikenali. Jalankan "help" untuk daftar perintah.`);
  }
}

const HELP_TEXT = `
NekoPoi Scraper

Penggunaan:
  node nekopoi.js <perintah> [parameter] [--fresh]

Perintah:
  home [page]                Beranda
  latest [page]              Rilis episode terbaru
  search <query> [page]      Pencarian
  categories                 Daftar kategori
  category <slug> [page]     Posting per kategori
  info [page]                Info terkini
  genres [filter]            Daftar genre
  genre <slug> [page]        Rilis per genre
  hentai-list [huruf] [q]    Daftar hentai A-Z
  jav-list [huruf] [q]       Daftar JAV A-Z
  schedule [producer]        Jadwal rilis
  random                     Detail acak
  detail <url|slug>          Detail seri atau episode
  series <slug|url>          Detail seri
  episode <slug|url>         Detail episode

Contoh:
  node nekopoi.js home
  node nekopoi.js search mahiru 1
  node nekopoi.js category 3d-hentai 1
  node nekopoi.js episode otonari-no-nie-subtitle-indonesia-episode-2
`;

export async function runCli(argv) {
  const parsed = parseCliArgs(argv);
  if (parsed.command === 'help') {
    console.log(HELP_TEXT);
    return;
  }

  const client = new NekopoiClient();
  const opts = { fresh: parsed.fresh };
  let output;

  switch (parsed.command) {
    case 'home':
      output = await client.getHome(parsed.page, opts);
      break;
    case 'latest':
      output = await client.getLatest(parsed.page, opts);
      break;
    case 'search':
      output = await client.search(parsed.query, parsed.page, opts);
      break;
    case 'categories':
      output = client.getCategories();
      break;
    case 'category':
      output = await client.getCategory(parsed.category, parsed.page, opts);
      break;
    case 'info':
      output = await client.getInfo(parsed.page, opts);
      break;
    case 'genres':
      output = await client.getGenres(parsed.filter, opts);
      break;
    case 'genre':
      output = await client.getByGenre(parsed.genre, parsed.page, opts);
      break;
    case 'hentai-list':
      output = await client.getHentaiList({ letter: parsed.letter, q: parsed.q }, opts);
      break;
    case 'jav-list':
      output = await client.getJavList({ letter: parsed.letter, q: parsed.q }, opts);
      break;
    case 'schedule':
      output = await client.getSchedule({ producer: parsed.producer, status: parsed.status }, opts);
      break;
    case 'random':
      output = await client.getRandom();
      break;
    case 'detail':
      output = await client.getDetail(parsed.target, opts);
      break;
    case 'series':
      output = await client.getSeries(parsed.target, opts);
      break;
    case 'episode':
      output = await client.getEpisode(parsed.target, opts);
      break;
  }

  console.log(JSON.stringify(stripNullValues(output), null, 2));
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runCli(process.argv.slice(2)).catch((err) => {
    console.error(`[Error] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
