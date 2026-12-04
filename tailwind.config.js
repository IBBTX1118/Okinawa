/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './itinerary-data.js', './js/**/*.js'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Noto Sans TC"', 'Inter', 'sans-serif']
      },
      colors: {
        okinawa: {
          ocean: '#0284c7',
          lagoon: '#06b6d4',
          coral: '#f43f5e',
          sand: '#fef3c7',
          surf: '#f0f9ff',
          deep: '#0369a1',
          emerald: '#059669',
          dark: '#0f172a'
        }
      },
      boxShadow: {
        glow: '0 4px 20px -2px rgba(2, 132, 199, 0.25)',
        card: '0 2px 12px -1px rgba(15, 23, 42, 0.06)'
      }
    }
  },
  plugins: []
};
