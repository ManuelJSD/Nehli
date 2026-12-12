const assert = require('node:assert/strict');
const { test } = require('node:test');
const chat = require('../utils/animeChat');

const anime = (id, title, genres, year = '2021', studios = []) => ({
    id, title, genres, year, studios, mean: 8, format: 'tv', episodes: 12, airingStatus: 'finished_airing'
});

test('season questions report only the requested airing status from MAL', () => {
    const query = chat.seasonalStatusQuestion('¿De la temporada Otoño 2026 ha terminado algún anime?');
    assert.deepEqual(query, { year: 2026, season: 'fall', status: 'finished_airing' });
    const result = chat.seasonalStatusReply(query, [
        anime(1, 'Serie finalizada', [], '2026'),
        { ...anime(2, 'Serie activa', [], '2026'), airingStatus: 'currently_airing' }
    ]);
    assert.match(result.reply, /Serie finalizada/);
    assert.doesNotMatch(result.reply, /Serie activa/);
    assert.equal(chat.seasonalStatusQuestion('Recomiéndame series terminadas de otoño de 2026'), null);
});

test('more details about a suggestion stays on the named title', () => {
    const title = 'Zero no Tsukaima: Princesses no Rondo';
    const input = chat.parseChat({
        prompts: ['Recomiéndame isekai', 'Háblame más sobre Zero no Tsukaima: Princesses no Rondo'],
        recent: [{ id: 3163, title }]
    });
    assert.equal(chat.wantsRecommendations(input), false);
    assert.equal(chat.referencedAnime(input), 3163);
    assert.match(chat.generalMessages(input, { titles: [title] })[1].content, /Princesses no Rondo/);
    const ordinal = chat.parseChat({ prompts: ['Dame más detalles del primero'], recent: input.recent });
    assert.equal(chat.referencedAnime(ordinal), 3163);
});

test('isekai recommendations require the MAL tag, inherit it on follow-up and exclude shown titles', () => {
    const steins = { ...anime(1, 'Steins;Gate', ['Sci-Fi']), tracking: { status: 'completed', score: 10 } };
    const titles = [
        anime(2, 'Saint Seiya', ['Adventure', 'Fantasy']),
        anime(3, 'Isekai A', ['Isekai']),
        anime(4, 'Isekai B', ['Isekai']),
        anime(5, 'Isekai C', ['Isekai'], '2020')
    ];
    const list = new Map([[steins.id, steins]]);
    const input = chat.parseChat({ prompts: ['Recomiéndame isekais de 2021', 'Dame más del mismo género'], shown: [3] });
    assert.ok(chat.wantsRecommendations(input));
    const criteria = chat.criteriaForChat(input);
    assert.deepEqual(criteria.genres, ['isekai']);
    const candidates = chat.candidatesForChat(titles, list, input.shown, criteria);
    assert.deepEqual(candidates.map(item => item.id), [4]);
    assert.deepEqual(chat.profileForChat(list, criteria), []);
    const reply = chat.chatResult('{"reply":"Menciones sin verificar","suggestions":[{"id":2},{"id":4}]}', candidates, criteria);
    assert.deepEqual(reply.items.map(item => item.chatReason), ['Isekai · 2021']);
    assert.doesNotMatch(reply.reply, /Menciones/);
});

test('studio and year apply together and factual anime questions use the general chat', () => {
    const titles = [
        anime(1, 'A', ['Action'], '2020', ['MAPPA']),
        anime(2, 'B', ['Action'], '2021', ['MAPPA']),
        anime(3, 'C', ['Action'], '2020', ['Bones'])
    ];
    const input = chat.parseChat({ prompts: ['Recomiéndame anime del estudio MAPPA de 2020'] });
    const candidates = chat.candidatesForChat(titles, new Map(), input.shown, chat.criteriaForChat(input));
    assert.deepEqual(candidates.map(item => item.id), [1]);
    const question = chat.parseChat({ prompts: ['¿Quién es el autor de Naruto?'] });
    assert.equal(chat.wantsRecommendations(question), false);
    assert.match(chat.generalMessages(question)[1].content, /Naruto/);
});

test('year ranges include intermediate years, and excluded genres stay out', () => {
    const input = chat.parseChat({ prompts: ['Recomiéndame isekais cortos de 2020 a 2023 sin terror'], variety: true });
    const criteria = chat.criteriaForChat(input);
    assert.deepEqual(criteria.years, [2020, 2021, 2022, 2023]);
    const titles = [
        anime(1, 'A', ['Isekai'], '2022'),
        anime(2, 'B', ['Isekai', 'Horror'], '2021'),
        { ...anime(3, 'C', ['Isekai'], '2020'), episodes: 24 },
        anime(4, 'D', ['Isekai'], '2024')
    ];
    assert.deepEqual(chat.candidatesForChat(titles, new Map(), input.shown, criteria).map(item => item.id), [1]);
    assert.match(chat.messagesForChat(titles, [], input.prompts, input.variety)[0].content, /distintas temáticas/);
});
