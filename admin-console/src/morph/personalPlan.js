export const versionKey = item => item.id + '@' + item.revision;
export const canStudy = item => item?.kind === 'teaching' && item.readiness !== 'outline';

export function planSuggestion(items, topic, seedId, revision) {
  const normalize = value => (value || '').toLowerCase().replace(/\s+/g, '');
  const text = normalize(topic).replace(/^(我想|我要)?(学习|学会|学|了解)/, '');
  const current = items.filter(x => x.publishedRevision === x.revision);
  const seed = items.find(x => x.id === seedId && (revision ? x.revision === Number(revision) : x.revision === x.publishedRevision));
  const match = x => text && (normalize(x.title).includes(text) || (normalize(x.title).length >= 3 && text.includes(normalize(x.title))));
  const course = seed?.kind === 'course' ? seed : current.find(x => x.kind === 'course' && normalize(x.title) === text) || current.find(x => x.kind === 'course' && match(x));
  const versions = new Map(items.map(x => [versionKey(x), x]));
  const selected = new Map();
  const append = item => {
    if (canStudy(item) && !selected.has(item.id)) selected.set(item.id, item);
  };
  append(seed);
  if (course) {
    for (const step of course.steps || []) append(versions.get(step.atomId + '@' + step.revision));
  } else {
    current.filter(canStudy).filter(match).slice(0, 6).forEach(append);
  }
  const steps = Array.from(selected.values()).slice(0,50);
  return {course, steps, title: (topic || seed?.title || '我的自选课程').slice(0,80)};
}

// Personal plans are optional. Show the original teacher sequence as advice.
export function prerequisiteHints(course, selected, items) {
  const hints = new Map();
  const positions = new Map(selected.map((s,i)=>[s.id,i]));
  const titles = new Map(items.map(x=>[x.id,x.title]));
  for (const step of course?.steps || []) {
    const index = positions.get(step.atomId);
    if (index == null || selected[index].revision !== step.revision) continue;
    const missing = (step.prerequisites || []).filter(id => !positions.has(id) || positions.get(id)>=index);
    if (missing.length) hints.set(step.atomId, missing.map(id=>titles.get(id)||'尚未开放的原子').join('、'));
  }
  return hints;
}
