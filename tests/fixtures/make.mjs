// Stand-ins shaped like YouTube's replies (made-up channels).
export const ch = (n) => 'UC' + String(n).padStart(22, 'x');

export function channelRenderer(n, title, handle) {
  return {
    channelRenderer: {
      channelId: ch(n),
      title: { simpleText: title },
      navigationEndpoint: { browseEndpoint: { browseId: ch(n), canonicalBaseUrl: '/@' + handle } },
      thumbnail: { thumbnails: [{ url: '//yt3.googleusercontent.com/av' + n + '=s88', width: 88 }, { url: '//yt3.googleusercontent.com/av' + n + '=s176', width: 176 }] },
      subscriberCountText: { simpleText: '@' + handle },
      videoCountText: { simpleText: '1.2M subscribers' }
    }
  };
}

export function firstPage(items, token) {
  const contents = [{ itemSectionRenderer: { contents: [{ shelfRenderer: { content: { expandedShelfContentsRenderer: { items } } } }] } }];
  if (token) contents.push({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } } });
  return { contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents } } } }] } } };
}

export function nextPage(items, token) {
  const continuationItems = [{ itemSectionRenderer: { contents: [{ shelfRenderer: { content: { expandedShelfContentsRenderer: { items } } } }] } }];
  if (token) continuationItems.push({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } } });
  return { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems } }] };
}

export function guide(entries) {
  const entry = ([n, title, handle]) => ({ guideEntryRenderer: { formattedTitle: { simpleText: title }, navigationEndpoint: { browseEndpoint: { browseId: ch(n), canonicalBaseUrl: '/@' + handle } }, thumbnail: { thumbnails: [{ url: 'https://yt3.ggpht.com/g' + n, width: 88 }] } } });
  const visible = entries.slice(0, 2).map(entry);
  const hidden = entries.slice(2).map(entry);
  return {
    items: [
      { guideSectionRenderer: { items: [{ guideEntryRenderer: { formattedTitle: { simpleText: 'Home' }, navigationEndpoint: { browseEndpoint: { browseId: 'FEwhat_to_watch' } } } },
        { guideEntryRenderer: { formattedTitle: { simpleText: 'Your channel' }, navigationEndpoint: { browseEndpoint: { browseId: ch(999) } } } }] } },
      { guideSubscriptionsSectionRenderer: { items: [...visible, { guideCollapsibleEntryRenderer: { expandableItems: hidden } }] } }
    ]
  };
}
