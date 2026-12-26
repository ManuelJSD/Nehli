const mysql = require('mysql2');

const INSERT_BATCH_ROWS = 200;
const INSERT_BATCH_BYTES = 512 * 1024;

function quoteIdentifier(name) {
    return '`' + String(name).replace(/`/g, '``') + '`';
}

function escapeValue(value, timezone = '+00:00') {
    if (value === null || value === undefined) return 'NULL';
    if (typeof value === 'boolean') return value ? '1' : '0';
    if (typeof value === 'number' || typeof value === 'bigint') {
        return (typeof value === 'bigint' || Number.isFinite(value)) ? String(value) : 'NULL';
    }
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
        return "X'" + Buffer.from(value).toString('hex') + "'";
    }
    if (value instanceof Date) return mysql.escape(value, false, timezone);
    if (typeof value === 'object') return mysql.escape(JSON.stringify(value), false, timezone);
    return mysql.escape(value, false, timezone);
}

function insertHeader(table, columns) {
    return `INSERT INTO ${quoteIdentifier(table)} (${columns.map(quoteIdentifier).join(', ')}) VALUES\n`;
}

function buildInsert(table, columns, rows, timezone = '+00:00') {
    if (!rows.length) return '';
    const values = rows.map(row =>
        '(' + columns.map(column => escapeValue(row[column], timezone)).join(', ') + ')'
    );
    return `${insertHeader(table, columns)}${values.join(',\n')};\n`;
}

function query(connection, sql) {
    return new Promise((resolve, reject) => {
        connection.query(sql, (error, results) => error ? reject(error) : resolve(results));
    });
}

function createTableSql(results) {
    const row = results?.[0];
    if (!row) return '';
    return Object.values(row).find(value => typeof value === 'string' && /^CREATE TABLE\b/i.test(value)) || '';
}

function isGeneratedColumn(column) {
    return /GENERATED/i.test(column.Extra || '');
}

async function writeDatabaseDump(sequelize, write) {
    const timezone = sequelize.options?.timezone || '+00:00';
    const connection = await sequelize.connectionManager.getConnection();
    let completed = false;
    let activeStream;

    try {
        await query(connection, 'SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        await query(connection, 'START TRANSACTION WITH CONSISTENT SNAPSHOT');

        const database = await query(connection, 'SELECT DATABASE() AS name');
        const databaseName = database?.[0]?.name || sequelize.config?.database || '';
        const tables = await query(connection,
            "SELECT TABLE_NAME AS name FROM information_schema.TABLES " +
            "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME");

        await write(
            '-- Nehli database backup\n' +
            `-- Database: ${databaseName}\n` +
            `-- Generated: ${new Date().toISOString()}\n\n` +
            "SET NAMES utf8mb4;\n" +
            "SET time_zone = '+00:00';\n" +
            'SET FOREIGN_KEY_CHECKS = 0;\n' +
            'SET UNIQUE_CHECKS = 0;\n' +
            "SET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';\n\n"
        );

        for (const { name } of tables) {
            const identifier = quoteIdentifier(name);
            const ddl = createTableSql(await query(connection, `SHOW CREATE TABLE ${identifier}`));
            if (!ddl) continue;

            await write(
                `--\n-- Table: ${name}\n--\n\n` +
                `DROP TABLE IF EXISTS ${identifier};\n` +
                `${ddl};\n\n`
            );

            const columns = (await query(connection, `SHOW FULL COLUMNS FROM ${identifier}`))
                .filter(column => !isGeneratedColumn(column))
                .map(column => column.Field);
            if (!columns.length) continue;

            const header = insertHeader(name, columns);
            const stream = connection.query(`SELECT * FROM ${identifier}`).stream();
            activeStream = stream;
            let batch = [];
            let batchBytes = 0;

            const flush = async () => {
                if (!batch.length) return;
                await write(`${header}${batch.join(',\n')};\n`);
                batch = [];
                batchBytes = 0;
            };

            for await (const row of stream) {
                const values = '(' + columns.map(column => escapeValue(row[column], timezone)).join(', ') + ')';
                batch.push(values);
                batchBytes += values.length;
                if (batch.length >= INSERT_BATCH_ROWS || batchBytes >= INSERT_BATCH_BYTES) await flush();
            }
            activeStream = undefined;
            await flush();
            await write('\n');
        }

        await write('SET FOREIGN_KEY_CHECKS = 1;\nSET UNIQUE_CHECKS = 1;\n');
        await query(connection, 'COMMIT');
        completed = true;
    } finally {
        if (activeStream) activeStream.destroy();
        if (!completed) await query(connection, 'ROLLBACK').catch(() => {});
        if (completed) sequelize.connectionManager.releaseConnection(connection);
        else await sequelize.connectionManager.destroyConnection(connection).catch(() => {});
    }
}

module.exports = { quoteIdentifier, escapeValue, buildInsert, writeDatabaseDump };
