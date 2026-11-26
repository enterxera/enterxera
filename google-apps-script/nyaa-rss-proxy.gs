/**
 * EnterXEra Anime — Nyaa.si RSS Proxy for Google Apps Script (script.google.com)
 *
 * Deploy as Web App:
 * 1. Open https://script.google.com -> New project
 * 2. Paste this script and save
 * 3. Deploy -> New deployment -> Web app
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 4. Copy the https://script.google.com/macros/s/.../exec URL
 *    and set it as NYAA_APPS_SCRIPT_URL in Cloudflare Dashboard Variables & Secrets.
 */
function doGet(e) {
  var category =
    e && e.parameter && (e.parameter.cat || e.parameter.c)
      ? e.parameter.cat || e.parameter.c
      : '1_2';
  var filter = e && e.parameter && e.parameter.f ? e.parameter.f : '0';
  var user = e && e.parameter && e.parameter.u ? '&u=' + encodeURIComponent(e.parameter.u) : '';
  var query = e && e.parameter && e.parameter.q ? '&q=' + encodeURIComponent(e.parameter.q) : '';
  var rssUrl =
    'https://nyaa.si/?page=rss&c=' +
    encodeURIComponent(category) +
    '&f=' +
    encodeURIComponent(filter) +
    user +
    query;

  var response = UrlFetchApp.fetch(rssUrl, {
    muteHttpExceptions: true,
    followRedirects: true,
    headers: {
      'User-Agent': 'EnterXEra-Anime-RSS-Relay/1.0',
    },
  });

  var statusCode = response.getResponseCode();
  var xmlText = response.getContentText();

  if (statusCode < 200 || statusCode >= 300) {
    return ContentService.createTextOutput(
      JSON.stringify({
        error: 'Upstream Nyaa RSS returned HTTP ' + statusCode,
        statusCode: statusCode,
      })
    ).setMimeType(ContentService.MimeType.JSON);
  }

  if (e && e.parameter && e.parameter.format === 'json') {
    try {
      var doc = XmlService.parse(xmlText);
      var root = doc.getRootElement();
      var channel = root.getChild('channel');
      var nyaaNs = XmlService.getNamespace('nyaa', 'https://nyaa.si/xmlns/nyaa');

      var items = channel.getChildren('item').map(function (item) {
        return {
          title: item.getChildText('title') || '',
          link: item.getChildText('link') || '',
          guid: item.getChildText('guid') || '',
          pubDate: item.getChildText('pubDate') || '',
          seeders: Number(item.getChildText('seeders', nyaaNs) || 0),
          leechers: Number(item.getChildText('leechers', nyaaNs) || 0),
          downloads: Number(item.getChildText('downloads', nyaaNs) || 0),
          infoHash: item.getChildText('infoHash', nyaaNs) || '',
          categoryId: item.getChildText('categoryId', nyaaNs) || '',
          category: item.getChildText('category', nyaaNs) || '',
          size: item.getChildText('size', nyaaNs) || '',
          trusted: item.getChildText('trusted', nyaaNs) === 'Yes',
          remake: item.getChildText('remake', nyaaNs) === 'Yes',
        };
      });

      return ContentService.createTextOutput(
        JSON.stringify({
          source: 'nyaa-apps-script',
          updatedAt: new Date().toISOString(),
          items: items,
        })
      ).setMimeType(ContentService.MimeType.JSON);
    } catch (parseErr) {
      return ContentService.createTextOutput(xmlText).setMimeType(ContentService.MimeType.XML);
    }
  }

  return ContentService.createTextOutput(xmlText).setMimeType(ContentService.MimeType.XML);
}
