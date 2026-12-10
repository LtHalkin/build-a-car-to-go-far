# Buildcar: Dust Road Garage

A browser game: bolt a car together from parts on a grid, fill the tank and see how far down the desert road it gets. Earn bolts per metre, buy frame pieces, wheels, fuel, seats, boosters and wings, open engine crates and merge three identical engines into a rarer one.

No build step. Static files only (Three.js is vendored in `vendor/`).

```bash
python3 -m http.server 8000
```

Deploy to Cloudflare Pages:

```bash
npx wrangler pages deploy . --project-name buildcar --branch main
```
