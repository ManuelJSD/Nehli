module.exports = config => config.set({
  frameworks: ['jasmine', '@angular-devkit/build-angular'],
  plugins: [
    require('karma-jasmine'),
    require('karma-chrome-launcher'),
    require('@angular-devkit/build-angular/plugins/karma')
  ],
  customLaunchers: {
    NehliHeadless: {
      base: 'Chrome',
      flags: [
        '--headless=new', '--disable-gpu', '--disable-dev-shm-usage',
        '--no-first-run', '--disable-crash-reporter', '--disable-breakpad',
        ...(process.env.NEHLI_CHROME_NO_SANDBOX === '1' ? ['--no-sandbox'] : [])
      ]
    }
  },
  reporters: ['dots']
});
