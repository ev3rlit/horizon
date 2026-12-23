module.exports = {
  plugins: [require('tailwindcss')({ content: ['./*.tsx', './ui/**/*.{ts,tsx}', './index.html'] })],
}
