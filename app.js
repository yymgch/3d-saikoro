'use strict';

// Application state
let scene, camera, renderer, world, orbitControls;
let diceList = [];
let isRolling = false;
let soundEnabled = true;
let multiRollCount = 1;
let selectedMaxVal = 6; // Default to D6
let selectedDiceType = 'd6'; // Standard dice type name
let activeTheme = 'obsidian';

// Theme configuration details (Base color for felt, dice background, dice text)
const themes = {
    obsidian: { felt: '#1e293b', diceBg: '#0f172a', diceFg: '#f8fafc' },
    cyberpunk: { felt: '#120222', diceBg: '#ff007f', diceFg: '#ffffff' },
    gold: { felt: '#11121a', diceBg: '#1c2331', diceFg: '#d4af37' },
    emerald: { felt: '#091812', diceBg: '#092f20', diceFg: '#a7f3d0' },
    cosmic: { felt: '#140e26', diceBg: '#2e1065', diceFg: '#f5f3ff' }
};

// Roll history and statistics state
let rollHistory = [];
// Stats format: statsData[maxVal] = { rollValue: count }
let statsData = {};

// Web Audio API context
let audioCtx = null;

// Synchronize and update mobile backdrop visibility state
function updateMobileBackdrop() {
    if (window.innerWidth <= 900) {
        const leftOpen = !document.body.classList.contains('left-collapsed');
        const rightOpen = !document.body.classList.contains('right-collapsed');
        if (leftOpen || rightOpen) {
            document.body.classList.add('mobile-panel-open');
        } else {
            document.body.classList.remove('mobile-panel-open');
        }
    } else {
        document.body.classList.remove('mobile-panel-open');
    }
}

// Initialize Web Audio
function initAudio() {
    if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') {
        audioCtx.resume();
    }
}

// Procedural sound generator for dice collisions
function playCollisionSound(velocity, isFloor = false) {
    if (!soundEnabled) return;
    try {
        initAudio();
        if (!audioCtx) return;

        let volume = Math.min(1.0, velocity / 12);
        if (volume < 0.05) return;

        // Create high-frequency noise buffer for the plastic "clack"
        let bufferSize = audioCtx.sampleRate * 0.08;
        let buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
        let data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
            data[i] = Math.random() * 2 - 1;
        }
        let noise = audioCtx.createBufferSource();
        noise.buffer = buffer;

        let filter = audioCtx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1100 + Math.random() * 500;
        filter.Q.value = 8;

        let clickGain = audioCtx.createGain();
        clickGain.gain.setValueAtTime(volume * 0.45, audioCtx.currentTime);
        clickGain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.05);

        noise.connect(filter);
        filter.connect(clickGain);
        clickGain.connect(audioCtx.destination);

        // Lower-frequency thump for floor/wall impacts
        if (isFloor) {
            let osc = audioCtx.createOscillator();
            let thumpGain = audioCtx.createGain();

            osc.type = 'triangle';
            osc.frequency.setValueAtTime(110, audioCtx.currentTime);
            osc.frequency.exponentialRampToValueAtTime(50, audioCtx.currentTime + 0.1);

            thumpGain.gain.setValueAtTime(volume * 0.25, audioCtx.currentTime);
            thumpGain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.12);

            osc.connect(thumpGain);
            thumpGain.connect(audioCtx.destination);

            osc.start();
            osc.stop(audioCtx.currentTime + 0.12);
        }

        noise.start();
        noise.stop(audioCtx.currentTime + 0.08);
    } catch (e) {
        console.warn("Audio Context failed to play sound: ", e);
    }
}

// Procedural Felt Texture generation
function createFeltTexture(baseColorHex) {
    let canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    let ctx = canvas.getContext('2d');
    ctx.fillStyle = baseColorHex;
    ctx.fillRect(0, 0, 256, 256);

    // Apply fine color noise to simulate felt
    let imgData = ctx.getImageData(0, 0, 256, 256);
    let data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
        let noise = (Math.random() - 0.5) * 14;
        data[i] = Math.max(0, Math.min(255, data[i] + noise));     // R
        data[i+1] = Math.max(0, Math.min(255, data[i+1] + noise)); // G
        data[i+2] = Math.max(0, Math.min(255, data[i+2] + noise)); // B
    }
    ctx.putImageData(imgData, 0, 0);

    let texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(5, 5);
    return texture;
}

// Initialize Three.js and Cannon.js
function init() {
    const container = document.getElementById('canvas-container');

    // 1. Three.js Scene Setup
    scene = new THREE.Scene();

    // Camera setup (looking down at the dice table)
    camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 1, 1000);
    camera.position.set(0, 180, 130);
    camera.lookAt(new THREE.Vector3(0, 0, 0));

    // Renderer setup
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x000000, 1);
    container.appendChild(renderer.domElement);

    // Camera Controls
    orbitControls = new THREE.OrbitControls(camera, renderer.domElement);
    orbitControls.target.set(0, 0, 0); // Center look-at target
    orbitControls.enableDamping = true;
    orbitControls.dampingFactor = 0.05;
    orbitControls.maxPolarAngle = Math.PI / 2.15; // Do not allow camera below table
    orbitControls.minDistance = 80;
    orbitControls.maxDistance = 400;

    // 2. Lighting Setup
    let ambientLight = new THREE.AmbientLight(0xffffff, 0.4);
    scene.add(ambientLight);

    // Main spot light casting soft shadows
    let spotLight = new THREE.SpotLight(0xffffff, 0.9);
    spotLight.position.set(100, 350, 80);
    spotLight.castShadow = true;
    spotLight.shadow.mapSize.width = 2048;
    spotLight.shadow.mapSize.height = 2048;
    spotLight.shadow.camera.near = 100;
    spotLight.shadow.camera.far = 600;
    spotLight.shadow.camera.fov = 50;
    spotLight.shadow.bias = -0.001;
    scene.add(spotLight);

    // Fill light
    let dirLight = new THREE.DirectionalLight(0xffffff, 0.2);
    dirLight.position.set(-100, 200, -50);
    scene.add(dirLight);

    // 3. Cannon.js Physics World Setup
    world = new CANNON.World();
    world.gravity.set(0, -300, 0); // Stronger gravity for faster settlement
    world.broadphase = new CANNON.NaiveBroadphase();
    world.solver.iterations = 15;
    world.dt = 1 / 60; // Explicitly set dt for deterministic simulation in dice.js

    Dice.DiceManager.setWorld(world);

    // 4. Floor Table Mesh and Physics plane
    let feltTexture = createFeltTexture(themes[activeTheme].felt);
    let floorMat = new THREE.MeshPhongMaterial({
        map: feltTexture,
        roughness: 0.9,
        metalness: 0.1
    });

    let floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    // Physics floor plane (slightly offset to match visual floor)
    let floorBody = new CANNON.Body({
        mass: 0,
        shape: new CANNON.Plane(),
        material: Dice.DiceManager.floorBodyMaterial
    });
    floorBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
    world.addBody(floorBody);

    // 5. Invisible Boundary Walls (keeps dice in view)
    let wallShapeWidth = 10;
    let wallMaterial = Dice.DiceManager.barrierBodyMaterial;

    // Left wall
    let wallLeft = new CANNON.Body({ mass: 0, material: wallMaterial });
    wallLeft.addShape(new CANNON.Box(new CANNON.Vec3(wallShapeWidth, 500, 1000)));
    wallLeft.position.set(-200, 0, 0);
    world.addBody(wallLeft);

    // Right wall
    let wallRight = new CANNON.Body({ mass: 0, material: wallMaterial });
    wallRight.addShape(new CANNON.Box(new CANNON.Vec3(wallShapeWidth, 500, 1000)));
    wallRight.position.set(200, 0, 0);
    world.addBody(wallRight);

    // Top wall (back)
    let wallTop = new CANNON.Body({ mass: 0, material: wallMaterial });
    wallTop.addShape(new CANNON.Box(new CANNON.Vec3(1000, 500, wallShapeWidth)));
    wallTop.position.set(0, 0, -150);
    world.addBody(wallTop);

    // Bottom wall (front)
    let wallBottom = new CANNON.Body({ mass: 0, material: wallMaterial });
    wallBottom.addShape(new CANNON.Box(new CANNON.Vec3(1000, 500, wallShapeWidth)));
    wallBottom.position.set(0, 0, 150);
    world.addBody(wallBottom);

    // Bind event finish to DiceManager
    // Callback is managed dynamically inside the animate loop in app.js

    // 6. Listeners
    window.addEventListener('resize', onWindowResize, false);
    onWindowResize(true); // Calculate initial zoom based on screen aspect ratio
    animate();
}

// Render loop
function animate() {
    requestAnimationFrame(animate);

    // Step physics if pre-calculation is running OR if real visual roll is active
    if (Dice.DiceManager.throwRunning || isRolling) {
        world.step(1 / 60);
    }

    // Update ThreeJS mesh positions/rotations from Cannon bodies
    for (let i = 0; i < diceList.length; i++) {
        diceList[i].updateMeshFromBody();
    }

    // Check if the visual roll has finished
    if (isRolling && !Dice.DiceManager.throwRunning) {
        let allStable = true;
        for (let i = 0; i < diceList.length; i++) {
            if (!diceList[i].isFinished()) {
                allStable = false;
                break;
            }
        }
        if (allStable && diceList.length > 0) {
            isRolling = false;
            onRollFinished();
        }
    }

    orbitControls.update();
    renderer.render(scene, camera);
}

// Window resize
// `initialLayout` is true only for the call made during init(); subsequent resize
// events must not reset the camera, otherwise the user's orbit/zoom is discarded
// (and on mobile the address-bar show/hide fires resize repeatedly, snapping the view).
function onWindowResize(initialLayout) {
    camera.aspect = window.innerWidth / window.innerHeight;

    if (initialLayout === true) {
        // Scale camera distance for tall portrait viewports to ensure dice stay centered and table borders fit
        if (camera.aspect < 1) {
            camera.position.set(0, 240, 170);
        } else {
            camera.position.set(0, 180, 130);
        }
    }

    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
}

// Generate the customized face texts for a dice of size `facesCount` given maximum value `maxVal`
function getDynamicFaceTexts(facesCount, maxVal) {
    let faceTexts = [' ', '0']; // Padding indices (offset matching DiceObject)
    
    if (facesCount === maxVal) {
        // Standard D-die matching
        for (let i = 1; i <= maxVal; i++) {
            faceTexts.push(i.toString());
        }
    } else if (maxVal < facesCount) {
        // Custom value less than standard die faces (e.g. Max 3 using D6 or Max 15 using D20)
        if (facesCount === 6 && (maxVal === 2 || maxVal === 3)) {
            // Symmetrical division
            // N=2: 1,2,1,2,1,2
            // N=3: 1,2,3,1,2,3
            let reps = 6 / maxVal;
            for (let r = 0; r < reps; r++) {
                for (let i = 1; i <= maxVal; i++) {
                    faceTexts.push(i.toString());
                }
            }
        } else if (facesCount === 10 && maxVal === 5) {
            // N=5: 1,2,3,4,5,1,2,3,4,5
            for (let r = 0; r < 2; r++) {
                for (let i = 1; i <= 5; i++) {
                    faceTexts.push(i.toString());
                }
            }
        } else {
            // General re-roll configuration
            // Fill 1..N
            for (let i = 1; i <= maxVal; i++) {
                faceTexts.push(i.toString());
            }
            // Fill remaining with re-roll symbol "↻"
            let remaining = facesCount - maxVal;
            for (let i = 0; i < remaining; i++) {
                faceTexts.push('↻');
            }
        }
    }
    return faceTexts;
}

// Determine which 3D model and configuration to construct
function getDiceConfig(maxVal) {
    let type = 'd6';
    let facesCount = 6;
    let diceClass = Dice.DiceD6;

    if (maxVal === 4) {
        type = 'd4';
        facesCount = 4;
        diceClass = Dice.DiceD4;
    } else if (maxVal === 2 || maxVal === 3 || maxVal === 6) {
        type = 'd6';
        facesCount = 6;
        diceClass = Dice.DiceD6;
    } else if (maxVal === 7 || maxVal === 8) {
        type = 'd8';
        facesCount = 8;
        diceClass = Dice.DiceD8;
    } else if (maxVal === 5 || maxVal === 9 || maxVal === 10) {
        type = 'd10';
        facesCount = 10;
        diceClass = Dice.DiceD10;
    } else if (maxVal === 11 || maxVal === 12) {
        type = 'd12';
        facesCount = 12;
        diceClass = Dice.DiceD12;
    } else if (maxVal >= 13 && maxVal <= 20) {
        type = 'd20';
        facesCount = 20;
        diceClass = Dice.DiceD20;
    }

    return { type, facesCount, diceClass };
}

// Clear all dice from scene
function clearDice() {
    if (Dice.DiceManager.throwRunning) return;
    for (let i = 0; i < diceList.length; i++) {
        let body = diceList[i].getObject().body;
        // Detach the collision listener bound in rollDice() before discarding the body.
        if (body._collideHandler) {
            body.removeEventListener('collide', body._collideHandler);
            body._collideHandler = null;
        }
        scene.remove(diceList[i].getObject());
        world.remove(body);
    }
    diceList = [];
    document.getElementById('result-overlay').classList.remove('active');
}

// Trigger a new roll
let currentRollResults = [];

function rollDice() {
    if (Dice.DiceManager.throwRunning || isRolling) return;
    initAudio();

    // Auto-collapse panels on mobile when rolling starts to avoid blocking viewport overlays
    if (window.innerWidth <= 900) {
        document.body.classList.add('left-collapsed', 'right-collapsed');
        updateMobileBackdrop();
    }

    document.body.classList.add('is-rolling');

    // 1. Clear old dice
    clearDice();

    const config = getDiceConfig(selectedMaxVal);
    const faceTexts = getDynamicFaceTexts(config.facesCount, selectedMaxVal);
    const themeColors = themes[activeTheme];

    let diceValues = [];
    currentRollResults = [];

    // Centered grid drop positions
    let rows = Math.ceil(multiRollCount / 3);
    let cols = Math.min(multiRollCount, 3);

    // 2. Create new dice models
    for (let i = 0; i < multiRollCount; i++) {
        let row = Math.floor(i / 3);
        let col = i % 3;

        let x = ((col - (cols - 1) / 2) * 55) + (Math.random() - 0.5) * 15;
        let z = ((row - (rows - 1) / 2) * 55) + (Math.random() - 0.5) * 15;
        let y = 100 + Math.random() * 20; // drop height

        // Instantiate
        let die = new config.diceClass({
            size: 32, // Model scale size
            backColor: themeColors.diceBg,
            fontColor: themeColors.diceFg,
            faceTexts: faceTexts
        });

        // Set initial physics coordinates
        die.getObject().body.position.set(x, y, z);
        // Random starting rotation
        die.getObject().body.quaternion.setFromEuler(
            Math.random() * Math.PI * 2,
            Math.random() * Math.PI * 2,
            Math.random() * Math.PI * 2
        );

        // Apply impulse spin & linear force
        let forceX = -300 + Math.random() * 600;
        let forceZ = -300 + Math.random() * 600;
        die.getObject().body.velocity.set(forceX / 10, -50, forceZ / 10);
        die.getObject().body.angularVelocity.set(
            (Math.random() * 15 + 10) * (Math.random() > 0.5 ? 1 : -1),
            (Math.random() * 15 + 10) * (Math.random() > 0.5 ? 1 : -1),
            (Math.random() * 15 + 10) * (Math.random() > 0.5 ? 1 : -1)
        );

        // Collide Sound trigger binding (keep a reference so clearDice can detach it)
        let collideHandler = function(e) {
            try {
                let velocity = e.contact.getImpactVelocityAlongNormal();
                // Check if hit floor or wall/die
                let isFloor = e.body.id === 0; // ID 0 is floor plane
                playCollisionSound(velocity, isFloor);
            } catch(err) {
                playCollisionSound(5, true);
            }
        };
        die.getObject().body._collideHandler = collideHandler;
        die.getObject().body.addEventListener('collide', collideHandler);

        scene.add(die.getObject());
        diceList.push(die);

        // 3. Pre-generate equal-probability results
        // Random target number uniformly from 1 to selectedMaxVal
        let resultVal = Math.floor(Math.random() * selectedMaxVal) + 1;
        currentRollResults.push(resultVal);

        // Map the result value to the die target face
        // Standard D4 operates slightly differently in the shift method due to inverted corners,
        // but the library shift logic accommodates it.
        diceValues.push({ dice: die, value: resultVal });
    }

    // 4. Run Cannon physics simulation and lock to the target values upon settle
    Dice.DiceManager.prepareValues(diceValues);

    // Set rolling state
    isRolling = true;
}

// Callback when all dice stable
function onRollFinished() {
    document.body.classList.remove('is-rolling');
    let sum = currentRollResults.reduce((a, b) => a + b, 0);

    // Display overlay if rolling single die, otherwise show sum
    let overlayText = sum.toString();
    if (multiRollCount > 1) {
        overlayText = sum.toString();
    }
    const resultOverlay = document.getElementById('result-overlay');
    resultOverlay.textContent = overlayText;
    resultOverlay.classList.add('active');

    // Update History Log
    let timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    let textDesc = `${multiRollCount}x D${selectedMaxVal}`;
    rollHistory.unshift({
        time: timeStr,
        desc: textDesc,
        results: [...currentRollResults],
        sum: sum
    });

    if (rollHistory.length > 25) {
        rollHistory.pop();
    }
    updateHistoryUI();

    // Update Stats
    if (!statsData[selectedMaxVal]) {
        statsData[selectedMaxVal] = {};
        for (let i = 1; i <= selectedMaxVal; i++) {
            statsData[selectedMaxVal][i] = 0;
        }
    }
    for (let res of currentRollResults) {
        if (statsData[selectedMaxVal][res] !== undefined) {
            statsData[selectedMaxVal][res]++;
        }
    }
    updateStatsUI();

    // Play a gentle victory completion tone
    playFinishedTone();
}

// Short beep synth code for roll completion
function playFinishedTone() {
    if (!soundEnabled) return;
    try {
        initAudio();
        if (!audioCtx) return;
        let osc = audioCtx.createOscillator();
        let gainNode = audioCtx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(600, audioCtx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(800, audioCtx.currentTime + 0.1);

        gainNode.gain.setValueAtTime(0.08, audioCtx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.15);

        osc.connect(gainNode);
        gainNode.connect(audioCtx.destination);

        osc.start();
        osc.stop(audioCtx.currentTime + 0.15);
    } catch(e) {}
}

// Update History List UI
function updateHistoryUI() {
    const list = document.getElementById('history-list');
    list.innerHTML = '';
    for (let item of rollHistory) {
        let div = document.createElement('div');
        div.className = 'history-item';

        let info = document.createElement('div');

        let title = document.createElement('span');
        title.className = 'dice-type';
        title.textContent = `[${item.time}] ${item.desc}`;

        let details = document.createElement('div');
        details.style.cssText = 'font-size:0.75rem; color:var(--text-secondary); margin-top:2px;';
        details.textContent = `Details: (${item.results.join(', ')})`;

        info.appendChild(title);
        info.appendChild(details);

        let result = document.createElement('div');
        result.className = 'roll-result';
        result.textContent = item.sum;

        div.appendChild(info);
        div.appendChild(result);
        list.appendChild(div);
    }
}

// Update Statistics Histograms
function updateStatsUI() {
    const statsList = document.getElementById('stats-list');
    statsList.innerHTML = '';

    const currentStats = statsData[selectedMaxVal];
    if (!currentStats) {
        statsList.innerHTML = `<div style="text-align:center; padding: 20px; color:var(--text-secondary); font-size:0.85rem;">No stats for D${selectedMaxVal} yet.<br>Roll some dice!</div>`;
        return;
    }

    let values = Object.values(currentStats);
    let maxCount = Math.max(...values, 0);

    for (let val = 1; val <= selectedMaxVal; val++) {
        let count = currentStats[val] || 0;
        let percentage = maxCount > 0 ? (count / maxCount) * 100 : 0;

        let row = document.createElement('div');
        row.className = 'stat-row';
        row.innerHTML = `
            <div class="stat-label">${val}</div>
            <div class="stat-bar-container">
                <div class="stat-bar" style="width: ${percentage}%"></div>
            </div>
            <div class="stat-value">${count}</div>
        `;
        statsList.appendChild(row);
    }
}

// Switch UI Theme
function changeTheme(themeName) {
    if (!themes[themeName]) return;
    activeTheme = themeName;

    // Apply class to body for CSS overrides without overwriting other structural classes
    for (let key in themes) {
        document.body.classList.remove(`theme-${key}`);
    }
    document.body.classList.add(`theme-${themeName}`);

    // Update active state in buttons
    document.querySelectorAll('.theme-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.theme === themeName);
    });

    // Update ThreeJS floor felt texture to match theme
    if (scene) {
        // Find floor and update felt texture color
        scene.traverse(node => {
            if (node instanceof THREE.Mesh && node.geometry instanceof THREE.PlaneGeometry) {
                node.material.map.dispose();
                node.material.map = createFeltTexture(themes[themeName].felt);
                node.material.needsUpdate = true;
            }
        });
    }
}

// Setup user interface controls
function setupUI() {
    // Dice buttons D4 - D20
    document.querySelectorAll('.dice-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.dice-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            let val = parseInt(btn.dataset.val);
            selectedMaxVal = val;
            selectedDiceType = btn.id;

            // Sync custom slider
            document.getElementById('custom-slider').value = val;
            document.getElementById('slider-val-num').textContent = val;

            updateStatsUI();
        });
    });

    // Custom Slider input
    const slider = document.getElementById('custom-slider');
    const sliderValNum = document.getElementById('slider-val-num');
    slider.addEventListener('input', (e) => {
        let val = parseInt(e.target.value);
        sliderValNum.textContent = val;
        selectedMaxVal = val;

        // Reset grid highlights
        document.querySelectorAll('.dice-btn').forEach(b => {
            b.classList.toggle('active', parseInt(b.dataset.val) === val);
        });

        updateStatsUI();
    });

    // Counter Multi-Roll controls
    const counterVal = document.getElementById('counter-val');
    document.getElementById('counter-minus').addEventListener('click', () => {
        if (multiRollCount > 1) {
            multiRollCount--;
            counterVal.textContent = multiRollCount;
        }
    });
    document.getElementById('counter-plus').addEventListener('click', () => {
        if (multiRollCount < 10) {
            multiRollCount++;
            counterVal.textContent = multiRollCount;
        }
    });

    // Theme Selector
    document.querySelectorAll('.theme-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            changeTheme(btn.dataset.theme);
        });
    });

    // Sound Switch toggle
    const soundToggle = document.getElementById('sound-toggle');
    soundToggle.addEventListener('change', (e) => {
        soundEnabled = e.target.checked;
        if (soundEnabled) initAudio();
    });

    // Trigger button roll
    document.getElementById('roll-btn').addEventListener('click', rollDice);

    // Clear board button
    document.getElementById('clear-btn').addEventListener('click', clearDice);

    // Initial Stats draw
    updateStatsUI();

    // --- Collapse / Expand Panels Logic ---
    const leftPanel = document.getElementById('left-panel');
    const rightPanel = document.getElementById('right-panel');
    const toggleLeftBtn = document.getElementById('toggle-left');
    const toggleRightBtn = document.getElementById('toggle-right');
    const closeLeftBtn = document.getElementById('close-left');
    const closeRightBtn = document.getElementById('close-right');
    const backdrop = document.getElementById('panel-backdrop');

    // On load, keep panels collapsed on mobile, but slide them open on desktop
    if (window.innerWidth <= 900) {
        document.body.classList.add('left-collapsed', 'right-collapsed');
    } else {
        document.body.classList.remove('left-collapsed', 'right-collapsed');
    }

    // Toggle Left Panel
    toggleLeftBtn.addEventListener('click', () => {
        document.getElementById('result-overlay').classList.remove('active');
        document.body.classList.remove('left-collapsed');
        // Auto-close right panel on mobile to avoid overcrowding
        if (window.innerWidth <= 900) {
            document.body.classList.add('right-collapsed');
        }
        updateMobileBackdrop();
    });
    closeLeftBtn.addEventListener('click', () => {
        document.body.classList.add('left-collapsed');
        updateMobileBackdrop();
    });

    // Toggle Right Panel
    toggleRightBtn.addEventListener('click', () => {
        document.getElementById('result-overlay').classList.remove('active');
        document.body.classList.remove('right-collapsed');
        // Auto-close left panel on mobile
        if (window.innerWidth <= 900) {
            document.body.classList.add('left-collapsed');
        }
        updateMobileBackdrop();
    });
    closeRightBtn.addEventListener('click', () => {
        document.body.classList.add('right-collapsed');
        updateMobileBackdrop();
    });

    // Clicking the backdrop closes drawers on mobile
    backdrop.addEventListener('click', () => {
        document.body.classList.add('left-collapsed', 'right-collapsed');
        updateMobileBackdrop();
    });

    // Handle screen resize to dynamically sync mobile classes
    window.addEventListener('resize', () => {
        updateMobileBackdrop();
    });

    // Mobile Roll FAB trigger
    const mobileRollBtn = document.getElementById('mobile-roll-btn');
    mobileRollBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        rollDice();
    });

    // --- Tap-to-Roll on the 3D Board ---
    let touchStartX = 0;
    let touchStartY = 0;
    let touchStartTime = 0;

    const canvasContainer = document.getElementById('canvas-container');
    canvasContainer.addEventListener('pointerdown', (e) => {
        touchStartX = e.clientX;
        touchStartY = e.clientY;
        touchStartTime = Date.now();
    });

    canvasContainer.addEventListener('pointerup', (e) => {
        let dx = e.clientX - touchStartX;
        let dy = e.clientY - touchStartY;
        let dist = Math.sqrt(dx * dx + dy * dy);
        let dt = Date.now() - touchStartTime;

        // If it's a quick tap and not a drag, and the clicked target is the WebGL renderer
        if (dist < 6 && dt < 300) {
            if (e.target === renderer.domElement) {
                // If panels are open on mobile, tap on board closes the panels
                const isLeftOpen = !document.body.classList.contains('left-collapsed');
                const isRightOpen = !document.body.classList.contains('right-collapsed');
                if (window.innerWidth <= 900 && (isLeftOpen || isRightOpen)) {
                    document.body.classList.add('left-collapsed', 'right-collapsed');
                    updateMobileBackdrop();
                } else {
                    rollDice();
                }
            }
        }
    });
}

// Global Keyboard inputs
window.addEventListener('keydown', (e) => {
    // Ignore shortcuts while an interactive control is focused so the key keeps its
    // native behaviour (e.g. Space activating a focused button) instead of double-firing.
    const el = document.activeElement;
    if (el && (el.tagName === 'BUTTON' || el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) {
        return;
    }

    // Space rolls
    if (e.code === 'Space') {
        e.preventDefault();
        rollDice();
    }
    // C clears
    if (e.code === 'KeyC') {
        clearDice();
    }
});

// Window load trigger
window.addEventListener('DOMContentLoaded', () => {
    init();
    setupUI();
    // Default theme init
    changeTheme('obsidian');
});


