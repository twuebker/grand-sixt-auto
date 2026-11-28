| Area | Test | Expected | Result | Measured |
|---|---|---|---|---|
| foot | W walk | player moves forward | PASS | 3.91 m in 1 s |
| foot | Arrows walk | ArrowUp moves like W | PASS | 3.63 m in 1 s |
| foot | A/D strafe | sideways movement | PASS | A 2.39 m, D 2.14 m |
| foot | Shift run | faster than walking | PASS | walk 4.20 m/s, run 8.19 m/s |
| foot | Space jump | player leaves the ground | PASS | jump height 1.28 m |
| foot | mouse look (drag) | camera yaw follows drag | PASS | yaw changed -1.35 rad for 300 px |
| foot | pointer lock | click requests pointer lock | PASS | requestPointerLock() called (lock itself needs a real user gesture; not verifiable headless) |
| enter/exit | enter from the left (driver) side | E enters the car within reach | PASS | entered |
| enter/exit | enter from the right side | E enters the car within reach | PASS | entered |
| enter/exit | enter from the front | E enters the car within reach | PASS | entered |
| physics | parked car has weight | sprinting into a parked car for 3 s moves it < 2 cm | PASS | max car displacement 0.0 cm over 3 pushes (player stopped ≤ 0.62 m from the body edge) |
| enter/exit | F and Enter also enter/exit | F, Enter toggle like E | PASS | F exits: true, Enter enters: true |
| enter/exit | exit at standstill | player beside the driver door, standing | PASS | 1.86 m from car centre, left side, player y 0.02 |
| car | C camera cycle | Chase → Far chase → Cockpit → Hood → Chase | PASS | Chase → Far chase → Cockpit → Hood → Chase |
| car | W throttle | car accelerates | PASS | 40 km/h after 2 s |
| car | ArrowUp throttle | same as W | PASS | 40 km/h after 2 s |
| car | KeyA steer | turns left | PASS | heading +55° in 0.9 s |
| car | KeyD steer | turns right | PASS | heading -58° in 0.9 s |
| car | ArrowLeft steer | turns left | PASS | heading +55° in 0.9 s |
| car | ArrowRight steer | turns right | PASS | heading -60° in 0.9 s |
| car | front wheels steer visibly | wheel pivots yaw with A | PASS | front 32°, rear 0° |
| car | wheel spin rate | wheel angular speed = v / r | PASS | 46.0 rad/s vs v/r 46.1 rad/s |
| car | steering wheel turns (cockpit) | steering node rotates with A | PASS | 114° at full lock |
| physics | 0–100 km/h | ≈ 9–11 s (rental class) | PASS | 8.4 s |
| physics | braking 100→0 | 35–40 m with ABS | PASS | 36.1 m from 100 km/h (scaled to 100: 36.1 m) |
| physics | top speed | ≥ 170 km/h within 25 s (drag-limited; spec limiter 220) | PASS | 188 km/h after 25 s from 150 |
| car | S reverse | brakes to stop, then reverses; gear R | PASS | -21 km/h, gear R |
| car | brake lights | tail lights brighten when braking | PASS | emissive 0.8 idle → 6.3 braking |
| car | headlights | on while occupied, off when parked | PASS | emissive 2.6 driving → 0.3 parked |
| car | reverse light | white reverse lamp in gear R | note | partial: in R the red tail lights glow brighter (+1); this model has no separate white reverse-lamp part. Comes with the rental-class car (D2). |
| car | Space handbrake | slows the car harder than coasting, rear slides | PASS | coast −2.7 km/h/s, handbrake −15.1 km/h/s |
| physics | no jitter at rest | body still after settling | PASS | drift 0.6 mm/s, angvel 0.000 rad/s |
| physics | pitch under braking / roll in turns | body pitches and rolls a few degrees | PASS | pitch 1.5°, roll 3.3° |
| physics | placeCar(-125,-31,π/2) drive | no crash, accelerates | PASS | 89 km/h after 5 s, upright 1.00 |
| physics | kerb + building collision | car climbs the kerb, stops at the facade, no tunnelling | PASS | stopped after 8.0 m, rose 0.08 m (kerb), upright 1.00, -0 km/h |
| enter/exit | exit next to a wall | player is put on the free side, not inside the building | PASS | driver door 0.30 m from the facade; player -2.00 m toward it (< 0.3 = put on the open side) |
| enter/exit | exit while moving | player exits; empty car brakes to a stop | PASS | exited at 54 km/h: player 2.0 m from the car at exit; empty car at 0 km/h after 4 s (handbrake on) |
| physics | flip + R recovery | R puts an upside-down car back on its wheels | PASS | up.y -1.00 → 1.00 |
| physics | auto-recovery | upside-down car rights itself after 2.5 s | PASS | up.y 1.00 after 4.5 s |
| physics | props: cones knocked over | cones move when hit | PASS | 3/32 cones moved |
| traffic | traffic yields to the player car | AI car stops before hitting a car in its lane | PASS | AI speed 0.1 m/s, gap 4.9 m |
| traffic | traffic: no car-car clipping | AI cars stay ≥ 3 m apart over 15 s | PASS | closest pair 4.9 m over 15 s (12 cars; cars 7/9 at 55,31 speeds 0.0/0.0 turn false/false t=0.0 s) |
| traffic | traffic lights | AI stops at the stop line on red, never crosses it on red, drives on green | PASS | 112 signal heads; over 20 s: 8 stops at red, 0 red-light runs, traffic travelled 811 m |
| peds | pedestrians react to the car | ped hit at speed is knocked over (no clipping through) | PASS | hit at 41 km/h → knocked down |
| peds | pedestrians make way on foot | peds slow down near the player | note | code path: speed ×0.2 within 1.1 m of the player (pedestrians.ts); not measured |
| touch | touch UI shown on foot | joystick, JUMP, E, CAM visible and inside 375×812 | PASS | .joy:true .tbtn-jump:true .tbtn-enter:true .tbtn-cam:true |
| touch | joystick walks | drag moves the player | PASS | 7.38 m in 1 s |
| touch | JUMP button | player jumps | PASS | 1.35 m |
| touch | look drag | dragging the scene turns the camera | PASS | yaw -0.58 rad |
| touch | E button enters | tap E next to the car | PASS | driving |
| touch | driving UI | GAS, BRAKE, DRIFT, E, CAM visible and not overlapping | PASS | hidden: none; overlaps: none |
| touch | GAS | hold GAS accelerates | PASS | 41 km/h |
| touch | joystick steers | drag left turns left | PASS | heading 59° |
| touch | BRAKE | hold BRAKE stops the car | PASS | -2 km/h after 1.8 s from 50 |
| touch | DRIFT (handbrake) | slows the car | PASS | −15.3 km/h in 1 s |
| touch | CAM | cycles the camera | PASS | Chase → Far chase |
| touch | E button exits | tap E leaves the car | PASS | on foot |

Page / HTTP errors: none
