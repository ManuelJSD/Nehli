const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/mysql');
const Account = require('./cuentas');

module.exports = sequelize.define('music_youtube_listening', {
    accountId: {
        type: DataTypes.INTEGER, primaryKey: true,
        references: { model: Account, key: 'id' }, onDelete: 'CASCADE'
    },
    videoId: { type: DataTypes.STRING(11), primaryKey: true },
    artist: { type: DataTypes.STRING(200), allowNull: false },
    plays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    lastPlayed: { type: DataTypes.DATE, allowNull: false }
}, { tableName: 'music_youtube_listening', timestamps: false });