/* The video stream watcher: reading a channel's Live tab, picking the
   show among several live streams, and understanding links and names.
   No network: YouTube's page is played by small fixtures. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveFromPage, pickShow, videoIdOf, channelPath, liveNowFromPage, TvWatch } from '../engine/tv.js';

const page = (items) => `<html><script>var ytInitialData = ${JSON.stringify({ contents: { richGridRenderer: { contents: items } } })};</script></html>`;
const lockup = (id, title, live) => ({ richItemRenderer: { content: { lockupViewModel: {
    contentId: id, contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
    metadata: { lockupMetadataViewModel: { title: { content: title } } },
    contentImage: { thumbnailViewModel: { overlays: [{ thumbnailOverlayBadgeViewModel: { thumbnailBadges: [{ thumbnailBadgeViewModel: {
        text: live ? 'LIVE' : '12:34', badgeStyle: live ? 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE' : 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT' } }] } }] } }
} } } });

test('everything live on a channel is found, and nothing that is not', () => {
    const html = page([
        lockup('XEF1ymxcU6Y', 'Test FM', true),
        lockup('tvSHOW00001', 'StationTV — Halloween special', true),
        lockup('oldVideo123', 'StationTV — last week (replay)', false)
    ]);
    assert.deepEqual(liveFromPage(html).map(v => v.videoId), ['XEF1ymxcU6Y', 'tvSHOW00001']);
    assert.deepEqual(liveFromPage('<html>no data</html>'), []);
});

test('the show is picked by a word in its title, not the 24/7 radio stream beside it', () => {
    const live = [{ videoId: 'XEF1ymxcU6Y', title: 'Test FM' }, { videoId: 'tvSHOW00001', title: 'StationTV — Halloween special' }];
    assert.equal(pickShow(live, 'StationTV').videoId, 'tvSHOW00001');
    assert.equal(pickShow(live, 'stationtv').videoId, 'tvSHOW00001', 'any case');
    assert.equal(pickShow(live, 'nope, halloween').videoId, 'tvSHOW00001', 'any of several words');
    assert.equal(pickShow(live, 'Late Night'), null, 'no match: not live');
    assert.equal(pickShow(live, '').videoId, 'XEF1ymxcU6Y', 'no word: the first live stream');
});

test('the older YouTube layout still works', () => {
    const html = page([{ videoRenderer: { videoId: 'abcdefghijk', title: { runs: [{ text: 'StationTV' }] }, badges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_LIVE_NOW' } }] } }]);
    assert.deepEqual(liveFromPage(html), [{ videoId: 'abcdefghijk', title: 'StationTV' }]);
});

test('links and channel names', () => {
    for (const s of ['https://www.youtube.com/watch?v=XEF1ymxcU6Y', 'youtu.be/XEF1ymxcU6Y', 'https://www.youtube.com/live/XEF1ymxcU6Y?si=x', 'XEF1ymxcU6Y'])
        assert.equal(videoIdOf(s), 'XEF1ymxcU6Y', s);
    assert.equal(videoIdOf('https://evil.example/watch?v=XEF1ymxcU6Y'), '', 'only YouTube');
    assert.equal(channelPath('@yourchannel'), '/@yourchannel');
    assert.equal(channelPath('yourchannel'), '/@yourchannel');
    assert.equal(channelPath('https://www.youtube.com/@yourchannel/streams'), '/@yourchannel');
    assert.equal(channelPath('UCabcdefghijklmnopqrstuv'), '/channel/UCabcdefghijklmnopqrstuv');
    assert.equal(channelPath('https://evil.example/@x'), '', 'only YouTube');
    assert.equal(channelPath('../../etc'), '');
});

test('a manual link is told apart: live now, or a replay', () => {
    assert.equal(liveNowFromPage('"liveBroadcastDetails":{"isLiveNow":true,"startTimestamp":"x"}'), true);
    assert.equal(liveNowFromPage('"liveBroadcastDetails":{"isLiveNow":false,"endTimestamp":"x"}'), false);
    assert.equal(liveNowFromPage('"videoDetails":{"videoId":"abc","isLive":true,"title":"t"}'), true);
    assert.equal(liveNowFromPage('"videoDetails":{"videoId":"abc","title":"a plain upload"}'), false);
});

test('pages get replay, and a flip to replay counts as a change', async () => {
    const tv = new TvWatch();
    let changes = 0; tv.on('change', () => changes++);
    tv.set({ live: true, videoId: 'abcdefghijk', title: '', replay: false });
    tv.set({ replay: true });
    assert.equal(changes, 2);
    let n = 0; tv.lookLive = async () => { n++; return false; };
    assert.equal(await tv.liveNow('abcdefghijk'), false);
    assert.equal(await tv.liveNow('abcdefghijk'), false);
    assert.equal(n, 1);                                   // looked up once, then remembered
    tv.lookLive = async () => { throw new Error('offline'); };
    assert.equal(await tv.liveNow('zzzzzzzzzzz'), true);  // a failed look on a new link: say live
});
