const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/mysql');
const Account = require('./cuentas');

module.exports = sequelize.define('music_radio_vote', {
    accountId: {
        type: DataTypes.INTEGER, primaryKey: true,
        references: { model: Account, key: 'id' }, onDelete: 'CASCADE'
    },
    key: { type: DataTypes.STRING(220), primaryKey: true },
    score: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
}, { tableName: 'music_radio_votes', timestamps: false });
