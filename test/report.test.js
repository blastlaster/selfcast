/* Report a problem (engine/report.js): facts and log lines, with anything secret-shaped blanked. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { blank, report, VERSION } = await import('../engine/report.js');

test('secret-shaped things in log lines are blanked', () => {
    assert.equal(blank('login failed password=hunter2 for Sam'), 'login failed password=[hidden] for Sam');
    assert.equal(blank('token: abc.def key="x y"'), 'token: [hidden] key=[hidden]');
    assert.equal(blank('Authorization: Basic c291cmNlOnB3'), 'Authorization: [hidden]');
    assert.equal(blank('sent Bearer eyJhbGciOi.x.y'), 'sent Bearer [hidden]');
    assert.equal(blank('GET http://source:pw@127.0.0.1:8000/live'), 'GET http://[hidden]@127.0.0.1:8000/live');
    assert.equal(blank('Playing Band - Song'), 'Playing Band - Song');
});

test('the report has the version, the facts given, and room to say what happened', () => {
    const t = report({ Stream: 'icecast, live', Secretish: 'pass=abc' });
    assert.match(t, /^What happened/);
    assert.match(t, new RegExp('SelfCast Studio\\s+' + VERSION.replace(/\./g, '\\.')));
    assert.match(t, /Stream\s+icecast, live/);
    assert.match(t, /pass=\[hidden\]/);
    assert.doesNotMatch(t, /abc/);
});
