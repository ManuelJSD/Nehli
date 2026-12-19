const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalizeAssEscapes } = require('../utils/subtitleText');

test('convierte espacios inseparables y saltos ASS en texto de subtítulos', () => {
    assert.equal(normalizeAssEscapes('\\h3 contra tres\\h'), '\u00a03 contra tres\u00a0');
    assert.equal(normalizeAssEscapes('uno\\Ndos\\ntres'), 'uno\ndos\ntres');
});

test('conserva las barras escapadas y el contenido normal', () => {
    assert.equal(normalizeAssEscapes('\\\\hola y texto normal'), '\\\\hola y texto normal');
    assert.equal(normalizeAssEscapes('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHola'),
        'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHola');
});
