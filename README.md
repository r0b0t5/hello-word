# hello-word

r0b0t5 is my name.  It's pronounced "robots".  But it's spelled with a "5" because I'm cooler than cool, and I think I'm some kind of hacker master or something.  Only problem is, I'm just learning to code, so I'm a leet-speak poser, basically.  I do however think robots in general are super cool, and I totes want to invent new ones and program them and stuff.

## Bolt Hollow

A cozy 3D village game about robots, where nothing ever happens. (Sixteen things happen.) Every shape, texture and sound is made by code: there are no image, model or audio files.

**Play it:** download this repo and open `index.html` in a browser. It works on phones too, if you put it on a web page.

- Move with WASD, the arrow keys, or by dragging.
- Do things with Space or the yellow button: talk, shake trees, fish, dig, sell junk, buy hats.
- There is a button in the plaza. Do not press it.

**Change it:** everything is in `game.js`. Good places to start:

- `CAST` holds the neighbours: their colours, what they say and what they want.
- `LOG` and `EVENTS` hold the ridiculous things that happen.
- `HATS` holds the hats and their prices.
- In the browser console, `boltHollow.trigger('duck')` starts an event. `boltHollow.events` lists them all.

The 3D drawing uses [three.js](https://threejs.org) (MIT licence), included in `lib/three.js`.
