const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Readable } = require('node:stream');
const { quoteIdentifier, escapeValue, buildInsert, writeDatabaseDump } = require('../utils/databaseBackup');

test('SQL identifiers and values are safely escaped', () => {
    assert.equal(quoteIdentifier('cuentas'), '`cuentas`');
    assert.equal(quoteIdentifier('a`b'), '`a``b`');
    assert.equal(escapeValue(null), 'NULL');
    assert.equal(escapeValue(true), '1');
    assert.equal(escapeValue(12.5), '12.5');
    assert.equal(escapeValue("O'Reilly"), "'O\\'Reilly'");
    assert.equal(escapeValue(Buffer.from([0, 255])), "X'00ff'");
    assert.equal(escapeValue(new Date(Date.UTC(2020, 0, 2, 3, 4, 5, 6)), '+00:00'), "'2020-01-02 03:04:05.006'");
    assert.equal(escapeValue({ a: 1 }), "'{\\\"a\\\":1}'");
    assert.equal(buildInsert('t', ['id', 'name'], []), '');
    assert.equal(buildInsert('t', ['id', 'name'], [{ id: 1, name: 'a' }]),
        "INSERT INTO `t` (`id`, `name`) VALUES\n(1, 'a');\n");
});

test('database dump streams schema and data for every base table', async () => {
    const rows = {
        cuentas: [{ id: 1, username: "O'Reilly", settings: { theme: 'dark' }, avatar: Buffer.from([0, 255]) }],
        watch_progress: []
    };
    const released = [];
    const destroyed = [];
    const queries = [];
    const connection = {
        query(sql, callback) {
            queries.push(sql);
            if (!callback) {
                const table = /SELECT \* FROM `([^`]+)`/.exec(sql)[1];
                return { stream: () => Readable.from(rows[table] || []) };
            }
            let result = [];
            if (sql.startsWith('SELECT DATABASE()')) result = [{ name: 'nehli' }];
            else if (sql.includes('information_schema.TABLES')) {
                result = Object.keys(rows).map(name => ({ name }));
            } else if (sql === 'SHOW CREATE TABLE `cuentas`') {
                result = [{ 'Create Table': 'CREATE TABLE `cuentas` (`id` int)' }];
            } else if (sql === 'SHOW CREATE TABLE `watch_progress`') {
                result = [{ 'Create Table': 'CREATE TABLE `watch_progress` (`id` int)' }];
            } else if (sql === 'SHOW FULL COLUMNS FROM `cuentas`') {
                result = [{ Field: 'id', Extra: 'auto_increment' }, { Field: 'username' }, { Field: 'settings' }, { Field: 'avatar' }];
            } else if (sql === 'SHOW FULL COLUMNS FROM `watch_progress`') {
                result = [{ Field: 'id' }];
            }
            process.nextTick(() => callback(null, result));
        }
    };
    const sequelize = {
        config: { database: 'nehli' },
        options: { timezone: '+00:00' },
        connectionManager: {
            async getConnection() { return connection; },
            releaseConnection(conn) { released.push(conn); },
            async destroyConnection(conn) { destroyed.push(conn); }
        }
    };
    let sql = '';
    await writeDatabaseDump(sequelize, async chunk => { sql += chunk; });

    assert.match(sql, /^-- Nehli database backup/);
    assert.match(sql, /DROP TABLE IF EXISTS `cuentas`;\nCREATE TABLE `cuentas`/);
    assert.match(sql, /INSERT INTO `cuentas` \(`id`, `username`, `settings`, `avatar`\) VALUES\n\(1, 'O\\'Reilly', '\{\\"theme\\":\\"dark\\"\}', X'00ff'\);/);
    assert.match(sql, /DROP TABLE IF EXISTS `watch_progress`;/);
    assert.match(sql, /SET FOREIGN_KEY_CHECKS = 1;\nSET UNIQUE_CHECKS = 1;\n$/);
    assert.equal(released.length, 1);
    assert.equal(destroyed.length, 0);
    assert.ok(queries.includes('COMMIT'));
});

test('database dump destroys the connection and rolls back on failure', async () => {
    const released = [];
    const destroyed = [];
    const connection = {
        query(sql, callback) {
            if (!callback) return { stream: () => Readable.from([]) };
            if (sql === 'SELECT DATABASE()') return process.nextTick(() => callback(null, [{ name: 'nehli' }]));
            if (sql.includes('information_schema.TABLES')) return process.nextTick(() => callback(null, []));
            return process.nextTick(() => callback(null, []));
        }
    };
    const sequelize = {
        config: { database: 'nehli' },
        options: { timezone: '+00:00' },
        connectionManager: {
            async getConnection() { return connection; },
            releaseConnection(conn) { released.push(conn); },
            async destroyConnection(conn) { destroyed.push(conn); }
        }
    };
    await assert.rejects(writeDatabaseDump(sequelize, async () => {
        throw new Error('El cliente cerró la conexión.');
    }));
    assert.equal(released.length, 0);
    assert.equal(destroyed.length, 1);
});
