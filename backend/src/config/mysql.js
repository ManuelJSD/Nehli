const { Sequelize } = require('sequelize');
const { createMySqlHealth } = require('./mysqlHealth');
const { migrateMusicCollections } = require('../utils/musicTracks');

const database = process.env.MYSQL_DATABASE;
const username = process.env.MYSQL_USER;
const password = process.env.MYSQL_PASSWORD;
const host = process.env.MYSQL_HOST;

const sequelize = new Sequelize(database, username, password, {
  host,
  dialect: 'mysql',
  dialectOptions: { connectTimeout: 5000 },
  logging: process.env.NODE_ENV === 'development' ? console.log : false,
});

async function dbConnectMySql() {
  await sequelize.authenticate();
  await sequelize.sync({ alter: false });
  await migrateMusicCollections(sequelize);
  console.log('MySQL conectado y tablas sincronizadas.');
}

const mysqlHealth = createMySqlHealth(() => sequelize.query('SELECT 1'));

module.exports = { sequelize, dbConnectMySql, mysqlHealth };
