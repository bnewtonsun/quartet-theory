-- Fills one Synthesizer V track for each singer from the song file that build_song.py wrote.
-- It reads Barbershop/song.json in your user folder. It keeps the voices of tracks named Tenor, Lead,
-- Baritone and Bass, replaces only the notes it made before, and asks first when you changed those by hand.
local TITLE = "Barbershop - sing the song"
local QUARTER = 705600000
local COUNT_IN = 4 -- empty quarter notes at the start, so that the first consonant can come before the beat
local EDGE = 21168000 -- the part at each end of a note that is left free for the slide to the next, 0.03 quarter notes
local NATURAL = false -- false: each note is tuned as a whole and flutters a little. true: the script also measures the voice and moves it onto the tuned chords
local LOOK = 0.02 -- seconds between the points of the flutter
local BACK = 1000000 -- just before the end of a note, where the next one has its own tuning again
local GLIDE, GLIDE_SHARE = 0.45, 0.5 -- seconds before the end where a printed slide to the next pitch begins, and the most of a short note it may take
local EARLY, LATE = 0.04, 0.08 -- seconds before and after a change of chord in which a held note moves to its new tuning
local SLIDE, OFF = 6, 20 -- hundredths of a second in which a voice may slide to a note, and how many cents still count as sliding
local CLOSE, ROUNDS, PATIENCE = 3, 4, 90 -- cents a note may be off, how often to correct, and seconds to wait for Synthesizer V
local NAMES = { T = "Tenor", L = "Lead", R = "Baritone", B = "Bass" }
local PREFIX = "Barbershop"
local VERSION = 11 -- goes up with every change, so that the app can tell whether Synthesizer V runs the newest script
-- Set by ear against the buzz of a chord. A little breath and less tension soften the bright tones, which bring the buzz out.
-- The flutter, in cents, moves each singer in their own quick way, too fast to hear as a change of pitch.
local TONE = {
  Tenor = { tension = -0.075, breathiness = 0.05 },
  Lead = { tension = -0.075, breathiness = 0.15 },
  Baritone = { tension = -0.075, breathiness = 0.05 },
  Bass = { tension = -0.075, breathiness = 0.15 },
}
local FLUTTER = { Tenor = 3.4, Lead = 3.9, Baritone = 4.2, Bass = 6.2 }
local LOUDER = { ["t r"] = { 0.3, 0.5 } } -- strength of the sounds at the start of a syllable, set by hand for "tree"
local BURSTS = { p = 1, t = 1, k = 1, b = 1, d = 1, g = 1 } -- sounds that burst when the mouth opens
local BURST = 0.25 -- how soon it opens, as a share of the sound. Set by hand for "got"
local problems = {}

function getClientInfo()
  return { name = TITLE, category = "Barbershop", author = "Barbershop chords", versionNumber = VERSION, minEditorVersion = 0x020101 }
end

-- Do something that a version of Synthesizer V may refuse, and remember the first refusal of each kind.
local function try(what, action)
  local ok, err = pcall(action)
  if not ok and not problems[what] then
    problems[what] = true
    problems[#problems + 1] = what .. ": " .. tostring(err)
  end
  return ok
end

local ESCAPES = { b = "\b", f = "\f", n = "\n", r = "\r", t = "\t" }

local function parse(text)
  local at = 1
  local value
  local function peek()
    at = text:find("%S", at) or #text + 1
    return text:sub(at, at)
  end
  local function expect(c)
    if peek() ~= c then error("the song file is damaged near character " .. at, 0) end
    at = at + 1
  end
  local function str()
    expect('"')
    local out = {}
    while true do
      local stop = text:find('["\\]', at)
      if not stop then error("the song file ends too early", 0) end
      out[#out + 1] = text:sub(at, stop - 1)
      at = stop + 1
      if text:sub(stop, stop) == '"' then return table.concat(out) end
      local c = text:sub(at, at)
      at = at + 1
      if c == "u" then
        out[#out + 1] = utf8.char(tonumber(text:sub(at, at + 3), 16))
        at = at + 4
      else out[#out + 1] = ESCAPES[c] or c end
    end
  end
  local function list(close, item)
    at = at + 1
    if peek() == close then at = at + 1 return end
    while true do
      item()
      if peek() ~= "," then break end
      at = at + 1
    end
    expect(close)
  end
  function value()
    local c = peek()
    if c == '"' then return str() end
    if c == "{" then
      local out = {}
      list("}", function()
        local key = str()
        expect(":")
        out[key] = value()
      end)
      return out
    end
    if c == "[" then
      local out = {}
      list("]", function() out[#out + 1] = value() end)
      return out
    end
    local word = text:match("^[%w%.%+%-]+", at) or ""
    at = at + #word
    if word == "true" then return true elseif word == "false" then return false elseif word == "null" then return nil end
    return tonumber(word) or error("the song file is damaged near character " .. at, 0)
  end
  return value()
end

local function folder() return (os.getenv("USERPROFILE") or os.getenv("HOME") or "") .. "/Barbershop/" end

local function readSong()
  local path = folder() .. "song.json"
  local file = io.open(path, "rb")
  if not file then error("There is no song file at " .. path .. ". Build it first.", 0) end
  local text = file:read("a")
  file:close()
  local song = parse(text)
  local code = 7
  for i = 1, #text do code = (code * 31 + text:byte(i)) % 10007 end
  song.code = code
  if not ({ ["0.7"] = 1, ["0.8"] = 1, ["0.12"] = 1, ["0.31"] = 1, ["0.34"] = 1, ["0.37"] = 1 })[song.contractVersion] then error("This script does not know song files of version " .. tostring(song.contractVersion) .. ".", 0) end
  return song
end

-- Tells the app that this song has arrived. Without the app nobody reads it, so a failure is no problem.
local function leaveReceipt(song)
  pcall(function()
    local file = io.open(folder() .. "received.json", "w")
    if not file then return end
    file:write(string.format('{"code": %d, "script": %d}\n', song.code, VERSION))
    file:close()
  end)
end

-- "7/2" quarter notes from the start of the song, as a place in the project
local function blicks(fraction)
  local top, bottom = fraction:match("^(%d+)/?(%d*)$")
  return tonumber(top) * QUARTER // (tonumber(bottom) or 1)
end

local function pitchNumber(name)
  local steps = { C = 0, D = 2, E = 4, F = 5, G = 7, A = 9, B = 11 }
  local letter, marks, octave = name:match("^(%u)([#b]*)(%d)$")
  local shift = marks:sub(1, 1) == "b" and -#marks or #marks
  return steps[letter] + shift + 12 * (tonumber(octave) + 1)
end

-- What a person could have changed by hand on a note
local function fingerprint(note)
  local parts = { string.format("%d %d %d %s %s", note:getOnset(), note:getDuration(), note:getPitch(), note:getLyrics(), note:getPhonemes()) }
  for i, p in ipairs(note:getAttributes().phonemes or {}) do
    if p.leftOffset then parts[#parts + 1] = string.format("%d@%.3f", i, p.leftOffset) end
    if p.strength and p.strength ~= 0 then parts[#parts + 1] = string.format("%d*%.3f", i, p.strength) end
  end
  return table.concat(parts, " ")
end

local function isOurs(group) return group:getName():sub(1, #PREFIX) == PREFIX end

local function changedByHand(track)
  local changed = 0
  for g = 2, track:getNumGroups() do
    local group = track:getGroupReference(g):getTarget()
    if isOurs(group) then
      for i = 1, group:getNumNotes() do
        local note = group:getNote(i)
        local fine, made = pcall(function() return note:getScriptData("barbershopMade") end)
        if fine and made and made ~= fingerprint(note) then changed = changed + 1 end
      end
    end
  end
  return changed
end

local function findTrack(project, name)
  local empty
  for i = 1, project:getNumTracks() do
    local track = project:getTrack(i)
    if track:getName() == name then return track end
    if track:getNumGroups() == 1 and track:getGroupReference(1):getTarget():getNumNotes() == 0 then empty = empty or track end
  end
  return nil, empty
end

-- In one project a tempo mark at 0 could not be changed by adding a new one, so each way is tried and checked.
local function setMark(axis, at, bpm)
  local ways = {
    function() axis:addTempoMark(at, bpm) end,
    function() axis:removeTempoMark(at) axis:addTempoMark(at, bpm) end,
    function() axis:addTempoMark(at + 0.0, bpm + 0.0) end,
  }
  for _, way in ipairs(ways) do
    pcall(way)
    if math.abs(axis:getTempoMarkAt(at).bpm - bpm) < 0.01 then return true end
  end
  return false
end

local function setTempo(axis, song)
  try("removing the old tempo marks", function()
    for _, mark in ipairs(axis:getAllTempoMarks()) do
      if mark.position > 0 then axis:removeTempoMark(mark.position) end
    end
  end)
  local wrong = {}
  for i, mark in ipairs(song.tempo) do
    local at = i == 1 and 0 or blicks(mark.at) + COUNT_IN * QUARTER
    if not setMark(axis, at, mark.bpm) then
      wrong[#wrong + 1] = string.format("%g at quarter note %g", mark.bpm, at / QUARTER)
    end
  end
  return wrong
end

local function lyric(n)
  if n.extends then return "-" end
  if not n.word then return "la" end
  return n.syllable > 1 and "+" or n.word
end

-- A quick, irregular movement for one singer, about 1 in size: 24 waves between 2 and 16 a second. It depends only on
-- the singer and the time, so running the script again gives the same singing.
local function flutterer(name)
  local seed, waves = 1, {}
  for i = 1, #name do seed = (seed * 31 + name:byte(i)) % 2147483647 end
  local function random()
    seed = seed * 48271 % 2147483647
    return seed / 2147483647
  end
  for _ = 1, 5 do random() end
  for i = 0, 23 do
    local rate = 2 + 14 * (i + random()) / 24
    waves[#waves + 1] = { rate = rate, phase = random() }
  end
  return function(seconds)
    local sum = 0
    for _, w in ipairs(waves) do sum = sum + math.sin(2 * math.pi * (w.rate * seconds + w.phase)) end
    return sum / math.sqrt(12)
  end
end

-- How many cents a held note has moved from the tuning it began with, at this second
local function bent(axis, n, now)
  local cents, moved = n.cents, 0
  for _, b in ipairs(n.bends or {}) do
    local at = axis:getSecondsFromBlick(blicks(b.at) + COUNT_IN * QUARTER)
    moved = moved + (b.cents - cents) * math.max(0, math.min(1, (now - at + EARLY) / (EARLY + LATE)))
    cents = b.cents
  end
  return moved
end

-- The flutter of the singer, and the held notes that move when the chord changes, as pitch deviation
local function addPitchLane(group, axis, notes, name)
  if #notes == 0 then return end
  local flutter, size, stop, bending = flutterer(name), FLUTTER[name] or 4, 0, {}
  for _, t in ipairs(notes) do
    stop = math.max(stop, t.stop)
    if t.n.bends and #t.n.bends > 0 and not t.n.slideTo then bending[#bending + 1] = t end
  end
  local first, places = axis:getSecondsFromBlick(notes[1].start), {}
  for i = 0, math.floor((axis:getSecondsFromBlick(stop) - first) / LOOK) do
    local at, free = math.floor(axis:getBlickFromSeconds(first + i * LOOK)), true
    for _, t in ipairs(bending) do if at > t.stop - 2 * BACK and at < t.stop + BACK then free = false end end
    if free then places[#places + 1] = at end
  end
  for _, t in ipairs(bending) do -- a bent note stays bent to its end, and no other note moves
    places[#places + 1] = t.stop - BACK
    places[#places + 1] = t.stop
  end
  table.sort(places)
  local lane = group:getParameter("pitchDelta")
  for _, at in ipairs(places) do
    local now = axis:getSecondsFromBlick(at)
    local cents = size * flutter(now)
    for _, t in ipairs(bending) do if t.start < at and at < t.stop then cents = cents + bent(axis, t.n, now) end end
    lane:add(at, math.floor(cents * 100 + 0.5) / 100)
  end
end

local function addNote(group, axis, n, natural)
  local start = blicks(n.at) + COUNT_IN * QUARTER
  local length = blicks(n.duration)
  if n.gap and n.gap > 0 then
    length = math.floor(axis:getBlickFromSeconds(axis:getSecondsFromBlick(start + length) - n.gap)) - start
  end
  local pitch = pitchNumber(n.pitch)
  local note = SV:create("Note")
  note:setTimeRange(start, length)
  note:setPitch(pitch)
  note:setLyrics(lyric(n))
  try("the rigid expression", function() note:setAttributes({ expValueX = -1, expValueY = -1 }) end)
  if n.phonemes then
    local symbols, timing, timed = {}, {}, false
    local louder = #n.phonemes > 2 and LOUDER[n.phonemes[1].symbol .. " " .. n.phonemes[2].symbol] or {}
    for i, p in ipairs(n.phonemes) do
      symbols[i] = p.symbol
      timing[i] = { leftOffset = p.start, strength = louder[i] or 0 } -- without a start, Synthesizer V times the sound itself
      if BURSTS[p.symbol] then timing[i].position, timing[i].activity = BURST, 1 end
      timed = timed or p.start ~= nil or louder[i] ~= nil or BURSTS[p.symbol] ~= nil
    end
    try("the sounds of the words", function() note:setPhonemes(table.concat(symbols, " ")) end)
    if timed then try("the timing of the sounds", function() note:setAttributes({ phonemes = timing }) end) end
  end
  group:addNote(note)
  try("the names of the notes", function()
    note:setScriptData("barbershopId", n.id)
    note:setScriptData("barbershopMade", fingerprint(note))
  end)
  local edge = math.min(EDGE, length // 8)
  if NATURAL or not n.slideTo then try("the tuning", function() note:setDetune(math.floor(n.cents + 0.5)) end) end
  if NATURAL then natural[#natural + 1] = { note = note, cents = n.cents, slides = n.slideTo ~= nil }
  elseif n.slideTo then try("the printed slides", function()
    local line, half = SV:create("PitchControlCurve"), length // 2 - edge
    line:setPosition(start + length // 2)
    line:setPitch(pitch + n.cents / 100)
    local points = {}
    local seconds = function(at) return axis:getSecondsFromBlick(start + length // 2 + at) end
    local stop = seconds(half)
    local glide, way = math.min(GLIDE, GLIDE_SHARE * (stop - seconds(-half))), pitchNumber(n.slideTo) - pitch
    local steps = math.max(1, math.ceil((axis:getSecondsFromBlick(start + length) - axis:getSecondsFromBlick(start)) / LOOK))
    for i = 0, steps do
      local at = -half + 2 * half * i // steps
      points[i + 1] = { at, bent(axis, n, seconds(at)) / 100 + way * math.max(0, 1 - (stop - seconds(at)) / glide) }
    end
    line:setPoints(points)
    group:addPitchControl(line)
  end) end
  if n.loudness then
    try("the loudness", function()
      local loudness = group:getParameter("loudness")
      loudness:add(start + edge, n.loudness)
      loudness:add(start + length - edge, n.loudness)
    end)
  end
  return start, start + length
end

local function fill(project, axis, part, name, natural)
  local track, empty = findTrack(project, name)
  local isNew = not track
  track = track or empty or project:getTrack(project:addTrack(SV:create("Track")))
  track:setName(name)
  for g = track:getNumGroups(), 2, -1 do
    if isOurs(track:getGroupReference(g):getTarget()) then track:removeGroupReference(g) end
  end
  local group = SV:create("NoteGroup")
  group:setName(PREFIX .. " " .. name)
  project:addNoteGroup(group)
  local stop, first, notes = 0, #natural + 1, {}
  for _, n in ipairs(part.notes) do
    local from, to = addNote(group, axis, n, natural)
    stop = math.max(stop, to)
    notes[#notes + 1] = { n = n, start = from, stop = to }
  end
  if not NATURAL then try("the movement of the voice", function() addPitchLane(group, axis, notes, name) end) end
  try("no vibrato", function()
    local vibrato = group:getParameter("vibratoEnv")
    vibrato:add(0, 0)
    vibrato:add(stop, 0)
  end)
  for kind, amount in pairs(TONE[name] or {}) do
    try("the tone of each singer", function()
      local line = group:getParameter(kind)
      line:add(0, amount)
      line:add(stop, amount)
    end)
  end
  local ref = SV:create("NoteGroupReference")
  ref:setTarget(group)
  track:addGroupReference(ref)
  for i = first, #natural do
    local t, after = natural[i], natural[i + 1]
    t.ref = ref
    if after and after.note:getOnset() == t.note:getOnset() + t.note:getDuration() then t.goesTo = after.note:getPitch() end
  end
  return isNew
end

-- The pitch Synthesizer V worked out for a note, in cents from the written pitch, and its number of steps.
local function sungPitch(t, step)
  local note, cents = t.note, {}
  local frames = note:getDuration() // step
  local curve = SV:getComputedPitchForGroup(t.ref, t.ref:getTimeOffset() + note:getOnset(), step, frames)
  for i = 1, frames do
    if type(curve[i]) == "number" then cents[i] = (curve[i] - note:getPitch()) * 100 end
  end
  return cents, frames
end

-- How many cents the middle of a note is from its written pitch, or nil while Synthesizer V has not worked it out.
local function middle(t, step)
  local cents, frames = sungPitch(t, step)
  local values = {}
  for i = frames * 3 // 10 + 1, frames * 8 // 10 do values[#values + 1] = cents[i] end
  if #values < 3 then return nil end
  table.sort(values)
  return values[#values // 2 + 1]
end

local function finish(text)
  if #problems > 0 then text[#text + 1] = "These did not work:\n" .. table.concat(problems, "\n") end
  SV:showMessageBox(TITLE, table.concat(text, "\n\n"))
  SV:finish()
end

-- Barbershop singers go from note to note without a slur. Where the voice reaches a note late, or leaves it early,
-- a short pitch line holds it near the note. The rest of the note keeps the voice's own movement.
local function shortenSlides(natural, step)
  local count = 0
  for _, t in ipairs(natural) do
    local cents, frames = sungPitch(t, step)
    local off = function(i) return cents[i] and cents[i] - t.cents or 0 end
    local late, early = 0, frames + 1
    for i = 1, frames // 2 do if math.abs(off(i)) > OFF then late = i end end
    local way = t.goesTo and t.goesTo - t.note:getPitch() or 0
    for i = frames, frames // 2 + 1, -1 do if off(i) * way > 0 and math.abs(off(i)) > OFF then early = i end end
    local spans = {}
    if late > SLIDE then spans[1] = { 3, math.min(late + SLIDE, frames - 2) } end
    if early <= frames - SLIDE and not t.slides then
      local from = math.max(early - SLIDE, 3)
      if spans[1] and from <= spans[1][2] + 2 then spans[1][2] = frames - 2 else spans[#spans + 1] = { from, frames - 2 } end
    end
    for _, span in ipairs(spans) do
      local half = (span[2] - span[1]) * step // 2
      if half > 0 then
        try("the slides between notes", function()
          local line, points, steps = SV:create("PitchControlCurve"), {}, math.max(1, (span[2] - span[1]) // 2)
          line:setPosition(t.note:getOnset() + (span[1] - 1) * step + half)
          line:setPitch(t.note:getPitch() + t.cents / 100)
          for k = 0, steps do
            local i = span[1] + (span[2] - span[1]) * k // steps
            points[k + 1] = { -half + 2 * half * k // steps, math.max(-OFF / 2, math.min(OFF / 2, off(i))) / 100 }
          end
          line:setPoints(points)
          t.ref:getTarget():addPitchControl(line)
        end)
      end
    end
    if #spans > 0 then count = count + 1 end
  end
  return count
end

-- Synthesizer V works out its pitch in the background, and a voice sings a little beside the pitch it is given.
-- So wait for its pitch, move each note by what it is off, and look again.
local function tune(natural, step, round, waited, text)
  local missing, far, offs = 0, 0, {}
  for i, t in ipairs(natural) do
    local ok, cents = pcall(middle, t, step)
    if ok and cents then
      offs[i] = t.cents - cents
      if math.abs(offs[i]) > CLOSE then far = far + 1 end
    else missing = missing + 1 end
  end
  if missing > 0 and waited < PATIENCE then
    SV:setTimeout(1000, function() tune(natural, step, round, waited + 1, text) end)
  elseif missing == #natural then
    text[#text + 1] = "Synthesizer V gave no pitch to tune. Choose the voices and run this script again, so that the chords are tuned."
    finish(text)
  elseif far > 0 and round < ROUNDS then
    for i, off in pairs(offs) do
      -- in a very short note the voice is still sliding, so a correction is never large
      local t = natural[i]
      local cents = math.max(t.cents - 60, math.min(t.cents + 60, t.note:getDetune() + off))
      try("the tuning", function() t.note:setDetune(math.floor(cents + 0.5)) end)
    end
    SV:setTimeout(3000, function() tune(natural, step, round + 1, 0, text) end)
  elseif round <= ROUNDS then
    text[#text + 1] = "Shortened the slides of " .. shortenSlides(natural, step) .. " notes."
    SV:setTimeout(3000, function() tune(natural, step, ROUNDS + 1, 0, text) end)
  else
    text[#text + 1] = (#natural - missing - far) .. " of " .. #natural .. " notes are within " .. CLOSE .. " cents of their place in the chord."
    if missing > 0 then text[#text + 1] = missing .. " notes could not be measured." end
    finish(text)
  end
end

local function run()
  local song = readSong()
  local project = SV:getProject()
  local changed = 0
  for _, part in ipairs(song.parts) do
    local track = findTrack(project, NAMES[part.voice] or part.voice)
    if track then changed = changed + changedByHand(track) end
  end
  if changed > 0 and not SV:showOkCancelBox(TITLE, changed .. " notes were changed by hand since this script made them. "
      .. "Press OK to replace them, or Cancel to keep everything as it is.") then
    SV:finish()
    return
  end
  project:newUndoRecord()
  local axis = project:getTimeAxis()
  local wrong = setTempo(axis, song)
  local fresh, count, natural = {}, 0, {}
  for i = #song.parts, 1, -1 do -- a new track appears above the older ones, so the first singer goes last
    local part = song.parts[i]
    local name = NAMES[part.voice] or part.voice
    if fill(project, axis, part, name, natural) then table.insert(fresh, 1, name) end
    count = count + #part.notes
  end
  leaveReceipt(song)
  local text = { "Synthesizer V " .. SV:getHostInfo().hostVersion .. ": " .. #song.parts .. " tracks with " .. count .. " notes. Song file code " .. song.code .. "." }
  if #fresh > 0 then text[#text + 1] = "Choose a voice for: " .. table.concat(fresh, ", ") .. "." end
  text[#text + 1] = "When you like how it sounds, export the four tracks as mono WAV files into " .. folder():gsub("\\", "/") .. "Exports. The app takes them from there."
  if #wrong > 0 then
    text[#text + 1] = "The tempo could not be set. Set it by hand and run this script again, so that the words are timed right:\n"
      .. table.concat(wrong, "\n")
  end
  if #fresh > 0 and NATURAL then text[#text + 1] = "Then run this script again, so that the chords are tuned to those voices." end
  if #fresh > 0 or not NATURAL then finish(text) return end
  local step = math.floor(axis:getBlickFromSeconds(0.01))
  SV:setTimeout(3000, function() tune(natural, step, 0, 0, text) end)
end

function main()
  local ok, err = pcall(run)
  if not ok then
    SV:showMessageBox(TITLE, tostring(err))
    SV:finish()
  end
end
