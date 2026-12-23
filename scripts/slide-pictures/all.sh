#!/bin/bash
# Renders every picture into final/, one after the other; the ones already there are left alone.
cd "$(dirname "$0")"; mkdir -p final
n(){ [ -f "final/$2" ] || node render.mjs "$1" "final/$2" "${@:3}" 2>&1 | grep -v ANGLE; }
n veil.glsl silk.png 2560 1440 48 SEED=0. ZOOM=2.26 TILT=.55 "P0=vec3(.996,.965,.915)" "P1=vec3(.965,.80,.68)" "P2=vec3(.80,.47,.42)" "P3=vec3(.44,.15,.22)" "P4=vec3(.16,.05,.10)"
n veil.glsl wave.png 2560 1440 48 SEED=8.8 ZOOM=2.2 TILT=.35 "P0=vec3(.955,.975,.985)" "P1=vec3(.74,.84,.90)" "P2=vec3(.42,.60,.72)" "P3=vec3(.13,.27,.40)" "P4=vec3(.035,.085,.16)"
n ridge.glsl ridge.png 2560 1440 48 "BG0=vec3(.030,.095,.33)" "BG1=vec3(.055,.19,.54)" "LINE0=vec3(.05,.35,.78)" "LINE1=vec3(.32,.84,1.)" GRID=13. WIDTH=1.6 SHIFT=.62 SCALE=1.02
n pt.glsl:glass.scene orbs.png 1920 1080 500 EXPO=.80 "LOW=vec3(.60,.67,.80)" "HIGH=vec3(.86,.90,.97)" "RIM=vec3(1.,.62,.45)" "RIM2=vec3(.45,.55,1.)" "GLASS=vec3(.70,.86,.98)" "ACC=vec3(.90,.42,.28)"
n pt.glsl:cup.scene cup.png 1920 1080 260 EXPO=.60 "OFF=vec3(-.95,.12,.25)" ZOOM=.27 "PAPER=vec3(.80,.74,.66)"
n pt.glsl:cup.scene cup-close.png 960 1280 260 EXPO=.60 "OFF=vec3(0.,.15,0.)" ZOOM=.29 "PAPER=vec3(.62,.40,.30)"
P="PANES=vec2(1.5,2.2)"
n pt.glsl:still.scene arch.png 960 1280 320 KIND=1 SUNX=-.8 "ACC=vec3(.62,.20,.12)" "$P" EXPO=.60
n pt.glsl:still.scene stones.png 960 1280 320 KIND=3 SUNX=-.8 "ACC=vec3(.70,.42,.10)" "$P" EXPO=.62 "WALL=vec3(.44,.52,.42)"
n pt.glsl:still.scene stairs.png 960 1280 320 KIND=4 SUNX=-.8 "ACC=vec3(.72,.24,.12)" "$P" EXPO=.62 "WALL=vec3(.40,.50,.60)"
n pt.glsl:still.scene ring.png 960 1280 320 KIND=5 SUNX=-.8 "ACC=vec3(.58,.17,.10)" "$P" EXPO=.60 "WALL=vec3(.82,.70,.58)"
n pt.glsl:still.scene vase.png 960 1280 320 KIND=2 SUNX=-.8 "ACC=vec3(.62,.20,.12)" "$P" EXPO=.60 "WALL=vec3(.74,.50,.40)"
n pt.glsl:dune.scene dune.png 1920 1080 200 EXPO=.64 STEPS=500 RELAX=.8 FAR=60.
n pt.glsl:form.scene form.png 1920 1080 220 EXPO=.60 "OFF=vec3(-1.05,.18,.25)" ZOOM=.30 "PAPER=vec3(.80,.75,.68)"
TILES=144 n pt.glsl:bloom.scene bloom.png 1080 1080 130 EXPO=.80 "IN=vec3(.78,.30,.25)" "OUT=vec3(.84,.66,.58)" "GROUND=vec3(.004,.004,.005)" STEPS=110
python3 pack.py
