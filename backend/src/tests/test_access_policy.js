const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function loadPolicy({ account = null, music = null } = {}) {
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(require.resolve('../utils/accessPolicy'), 'utf8'), {
        module,
        require: name => ({
            '../models/accountPolicy': { findByPk: async () => account },
            '../models/musicAccess': { findByPk: async () => music }
        })[name]
    });
    return module.exports;
}

test('category policy blocks restricted categories irrespective of case and Unicode composition', () => {
    const policy = loadPolicy();
    const req = { access: { deniedCategories: ['Animación'] }, query: { category: 'ANIMACIO\u0301N' } };
    let status;
    let advanced = 0;
    const res = { status(code) { status = code; return this; }, json() {} };
    policy.requireCategory(req, res, () => advanced++);
    assert.equal(status, 403);
    assert.equal(advanced, 0);
    req.query.category = 'Series';
    policy.requireCategory(req, res, () => advanced++);
    assert.equal(advanced, 1);
});

test('account policy retains pending and category restrictions for ordinary accounts', async () => {
    const policy = loadPolicy({ account: { pending: true, deniedCategories: '["Anime"]' } });
    const ordinary = await policy.policyFor({ id: 1, role: 'user' });
    const administrator = await policy.policyFor({ id: 2, role: 'admin' });
    assert.equal(ordinary.pending, true);
    assert.deepEqual([...ordinary.deniedCategories], ['Anime']);
    assert.equal(administrator.pending, false);
    assert.equal(administrator.deniedCategories.length, 0);
});
