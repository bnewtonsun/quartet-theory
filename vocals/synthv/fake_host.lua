-- A stand-in for the parts of Synthesizer V that the script uses, for the tests. It refuses what the real program refused.
host = { tracks = {}, library = {}, marks = { [0] = 120 }, answer = true, stubborn = false, voices = true, waiting = {}, finished = 0 }
local function strict(o) return setmetatable(o, { __index = function(_, k) error("Synthesizer V has no " .. tostring(k)) end }) end
local make = {}

function make.Note()
  local s = { ph = "", data = {}, det = 0 }
  return strict({ s = s,
    setTimeRange = function(_, a, b) assert(math.type(a) == "integer" and math.type(b) == "integer" and b > 0) s.on, s.dur = a, b end,
    setPitch = function(_, p) s.pitch = p end, setLyrics = function(_, l) s.lyric = l end, setPhonemes = function(_, p) s.ph = p end,
    setAttributes = function(_, a) s.at, s.x, s.y = a.phonemes or s.at, a.expValueX or s.x, a.expValueY or s.y end, setScriptData = function(_, k, v) s.data[k] = v end,
    getOnset = function() return s.on end, getDuration = function() return s.dur end, getPitch = function() return s.pitch end,
    getLyrics = function() return s.lyric end, getPhonemes = function() return s.ph end, getAttributes = function() return { phonemes = s.at } end,
    getScriptData = function(_, k) return s.data[k] end, getDetune = function() return s.det end,
    setDetune = function(_, d) assert(math.type(d) == "integer") s.det = d end })
end

function make.PitchControlCurve()
  local s = {}
  return strict({ s = s, setPosition = function(_, p) s.at = p end, setPitch = function(_, p) s.pitch = p end,
    setPoints = function(_, p)
      for i = 2, #p do assert(math.type(p[i][1]) == "integer" and p[i][1] > p[i - 1][1]) end
      assert(p[1][1] == -p[#p][1])
      s.points = p
    end })
end

function make.NoteGroup(isMain)
  local s = { name = "main", notes = {}, lines = {}, params = {} }
  return strict({ s = s, setName = function(_, n) s.name = n end, getName = function() return s.name end,
    addNote = function(_, n) assert(not isMain, "notes cannot be added to a track's main group") s.notes[#s.notes + 1] = n end,
    getNumNotes = function() return #s.notes end, getNote = function(_, i) return s.notes[i] end,
    addPitchControl = function(_, c) s.lines[#s.lines + 1] = c end,
    getParameter = function(_, name)
      assert(({ pitchDelta = 1, vibratoEnv = 1, loudness = 1, gender = 1, tension = 1, breathiness = 1 })[name])
      s.params[name] = s.params[name] or {}
      return strict({ add = function(_, at, v) table.insert(s.params[name], { at, v }) end })
    end })
end

function make.NoteGroupReference()
  local s = {}
  return strict({ getTimeOffset = function() return 0 end, setTarget = function(_, g) s.group = g end, getTarget = function() return s.group end })
end

function make.Track()
  local main = make.NoteGroupReference()
  main:setTarget(make.NoteGroup(true))
  local s = { refs = { main }, name = "Track" }
  return strict({ s = s, setName = function(_, n) s.name = n end, getName = function() return s.name end,
    addGroupReference = function(_, r)
      local known = false
      for _, g in ipairs(host.library) do known = known or g == r:getTarget() end
      assert(known, "the group is not in the library")
      s.refs[#s.refs + 1] = r
    end,
    removeGroupReference = function(_, i) assert(i > 1) table.remove(s.refs, i) end,
    getNumGroups = function() return #s.refs end, getGroupReference = function(_, i) return s.refs[i] end })
end

local function sorted()
  local at = {}
  for k in pairs(host.marks) do at[#at + 1] = k end
  table.sort(at)
  return at
end

local axis = strict({
  addTempoMark = function(_, at, bpm) if not host.stubborn then host.marks[math.tointeger(at)] = bpm end end,
  removeTempoMark = function(_, at) if at > 0 then host.marks[at] = nil end end,
  getAllTempoMarks = function()
    local out = {}
    for _, at in ipairs(sorted()) do out[#out + 1] = { position = at, bpm = host.marks[at] } end
    return out
  end,
  getTempoMarkAt = function(_, at)
    local found
    for _, k in ipairs(sorted()) do if k <= at then found = { position = k, bpm = host.marks[k] } end end
    return found
  end,
  getSecondsFromBlick = function(_, b)
    local at, sum = sorted(), 0
    for i, k in ipairs(at) do if k < b then sum = sum + (math.min(b, at[i + 1] or b) - k) / 705600000 * 60 / host.marks[k] end end
    return sum
  end,
  getBlickFromSeconds = function(_, t)
    local at, sum = sorted(), 0
    for i, k in ipairs(at) do
      local rate = 60 / host.marks[k] / 705600000
      local span = at[i + 1] and (at[i + 1] - k) * rate or math.huge
      if sum + span >= t then return k + (t - sum) / rate end
      sum = sum + span
    end
  end })

local project = strict({ newUndoRecord = function() end, getTimeAxis = function() return axis end,
  addTrack = function(_, t) host.tracks[#host.tracks + 1] = t return #host.tracks end, getTrack = function(_, i) return host.tracks[i] end,
  getNumTracks = function() return #host.tracks end, addNoteGroup = function(_, g) host.library[#host.library + 1] = g end })

-- Each voice sings some cents beside the pitch it is given, moves around it, and is 0.2 seconds late on every note
-- unless a pitch line holds it. The first answers come late.
local asked = 0
local function computed(_, ref, at, step, frames)
  asked = asked + 1
  local out = {}
  if host.voices and asked > 10 then
    for _, n in ipairs(ref:getTarget().s.notes) do
      if n.s.on == at then
        for i = 1, frames do
          out[i] = n.s.pitch + (n.s.det + n.s.pitch % 7 * 5 + 8 * math.sin(i / 9)) / 100 - math.max(0, 20 - i) / 10
          for _, l in ipairs(ref:getTarget().s.lines) do
            local x = at + (i - 1) * step - l.s.at
            if x >= l.s.points[1][1] and x <= l.s.points[#l.s.points][1] then out[i] = l.s.pitch end
          end
        end
      end
    end
  end
  return out
end

SV = strict({ getComputedPitchForGroup = computed, setTimeout = function(_, _, f) host.waiting[#host.waiting + 1] = f end, create = function(_, kind) return make[kind]() end, getProject = function() return project end, finish = function() host.finished = host.finished + 1 end,
  showMessageBox = function(_, _, text) host.message = text end, getHostInfo = function() return { hostVersion = "test" } end,
  showOkCancelBox = function(_, _, text) host.question = text return host.answer end })
host.tracks[1] = make.Track() -- a new project has one empty track
