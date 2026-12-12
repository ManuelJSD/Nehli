const assert = require('node:assert/strict');
const { test } = require('node:test');
const chat = require('../utils/animeChat');

const anime = (id, title, genres, year = '2021', studios = []) => ({
    id, title, genres, year, studios, mean: 8, format: 'tv', episodes: 12, airingStatus: 'finished_airing'
});

test('looking for about 12 episodes uses the catalogue and rejects a 64-episode series', () => {
    const input = chat.parseChat({ prompts: ['Estoy buscando algún anime corto para ver en una noche, tal vez unos 12 episodios más o menos.'] });
    assert.ok(chat.wantsRecommendations(input));
    const criteria = chat.criteriaForChat(input);
    assert.equal(criteria.maxEpisodes, 13);
    const titles = [anime(1, 'Serie corta', []), { ...anime(2, 'Serie larga', []), episodes: 64 }];
    assert.deepEqual(chat.candidatesForChat(titles, new Map(), input.shown, criteria).map(item => item.id), [1]);
});

test('one-evening picks from my pending list exclude new, longer and unknown-duration titles', () => {
    const titles = [1, 2, 3, 4].map(id => ({
        ...anime(id, 'Título ' + id, []), episodes: id === 3 ? 12 : 1,
        episodeDuration: id === 3 ? 24 * 60 : id === 4 ? 0 : 90 * 60
    }));
    const list = new Map(titles.slice(1).map(item => [item.id, {
        ...item, tracking: { status: 'plan_to_watch', episodes: 0, score: 0 }
    }]));
    const input = chat.parseChat({ prompts: ['De mis animes pendientes, ¿cuál me recomendarías para ver en una noche?'] });
    const criteria = chat.criteriaForChat(input);
    assert.ok(chat.wantsRecommendations(input));
    const picks = chat.candidatesForChat(titles, list, input.shown, criteria);
    assert.deepEqual(picks.map(item => item.id), [2]);
    assert.match(chat.chatResult('{"suggestions":[{"id":2}]}', picks, criteria).items[0].chatReason, /pendientes.*90 min/);
    const followup = chat.parseChat({ prompts: [...input.prompts, 'Pero no quiero películas'] });
    assert.ok(chat.wantsRecommendations(followup));
    const updated = chat.criteriaForChat(followup);
    assert.ok(updated.pending && updated.evening && updated.seriesOnly);
    assert.deepEqual(chat.candidatesForChat([{ ...titles[1], format: 'movie' }], list, followup.shown, updated), []);
    assert.equal(JSON.parse(chat.generalMessages(followup, undefined, 'UsuarioFixture')[1].content).username, 'UsuarioFixture');
    const request = chat.parseChat({ prompts: [...input.prompts,
        'No quiero películas, tampoco segundas temporadas. Puedo ver hasta 12/13 episodios.'] });
    const refined = chat.criteriaForChat(request);
    assert.ok(refined.pending && refined.firstOnly && refined.seriesOnly);
    assert.equal(refined.maxEpisodes, 13);
    assert.equal(refined.evening, false);
    const pending = { status: 'plan_to_watch', episodes: 0, score: 0 };
    const options = [
        { ...anime(11, 'Shiguang Dailiren II', []), tracking: pending },
        { ...anime(12, 'Vinland Saga Season 2', []), tracking: pending },
        { ...anime(13, '91 Days', []), tracking: pending },
        { ...anime(14, 'Serie larga', []), episodes: 14, tracking: pending }
    ];
    assert.deepEqual(chat.candidatesForChat(options, new Map(options.map(item => [item.id, item])), request.shown, refined)
        .map(item => item.id), [13]);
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
