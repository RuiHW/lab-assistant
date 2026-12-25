import {
  addDaysToDateString,
  deepClone,
  planEndpointHarvest,
  planLitterWeaning,
  toLocalDateString,
  validateBreeding,
  validateCohort,
  validateCryoBox,
  validateSchedule
} from '../../../shared/src/index.js';
import { uid } from '../utils/dom.js';

const clone = deepClone;

export const animalMethods = {
  async completeCageCheck(cohortId, cageId, note = '') {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return;
    const cage = cohort.cages.find((cg) => cg.cageId === cageId);
    if (!cage) return;

    const today = toLocalDateString(new Date());
    const interval = Number(cage.checkIntervalDays || 3);
    cage.lastCheckedAt = today;
    cage.nextCheckAt = addDaysToDateString(today, interval);
    cage.checkHistory = cage.checkHistory || [];
    cage.checkHistory.unshift({
      checkedAt: new Date().toISOString(),
      note: (note || '').trim() || '已完成巡检，状态正常'
    });

    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`${cage.cageId} 已记录检查，下次检查安排在 ${cage.nextCheckAt}`, 'success');
  },

  async updateCageSchedule(cohortId, cageId, { nextCheckAt, checkIntervalDays, checkPurpose }) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    const cage = cohort.cages.find((cg) => cg.cageId === cageId);
    if (!cage) return false;

    cage.nextCheckAt = nextCheckAt;
    cage.checkIntervalDays = Number(checkIntervalDays);
    cage.checkPurpose = (checkPurpose || '').trim() || '常规巡检';

    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`${cage.cageId} 检查计划已更新`, 'success');
    return true;
  },

  async addCohortWithCage(payload) {
    const today = toLocalDateString(new Date());
    const cohortId = uid('cohort');
    const cageId = (payload.cageId || '').trim() || `C-${Math.floor(10 + Math.random() * 89)}`;
    const count = Math.max(1, Math.min(20, Number.parseInt(payload.animalCount || '4', 10) || 4));
    const group = (payload.group || '').trim() || '实验组';
    const interval = Math.max(1, Number.parseInt(payload.checkIntervalDays || '3', 10) || 3);
    const nextCheckAt = payload.nextCheckAt || addDaysToDateString(today, interval);

    const animals = [];
    for (let i = 1; i <= count; i += 1) {
      const code = `${cageId.replace(/[^A-Za-z0-9]/g, '')}-${String(i).padStart(2, '0')}`;
      animals.push({
        animalId: code,
        cageId,
        earTag: String(i).padStart(2, '0'),
        sex: payload.sex || 'M',
        group,
        genotype: payload.genotype || '待鉴定',
        status: 'alive',
        notes: ''
      });
    }

    const newCohort = {
      cohortId,
      name: (payload.name || '').trim(),
      strain: (payload.strain || '').trim() || 'C57BL/6J',
      modelingMethod: (payload.modelingMethod || '').trim() || '常规饲养观察',
      startDate: today,
      status: 'active',
      notes: (payload.notes || '').trim(),
      cages: [
        {
          cageId,
          label: (payload.cageLabel || '').trim() || `${cageId}（${group}）`,
          location: (payload.cageLocation || '').trim() || 'SPF 动物房',
          group,
          checkIntervalDays: interval,
          nextCheckAt,
          checkPurpose: (payload.checkPurpose || '').trim() || '常规巡检与状态确认',
          lastCheckedAt: null,
          checkHistory: []
        }
      ],
      animals
    };

    const res = validateCohort(newCohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`已创建批次「${res.data.name}」与笼位 ${cageId}`, 'success');
    return true;
  },

  async addCageToCohort(cohortId, payload) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    const today = toLocalDateString(new Date());
    const cageId = (payload.cageId || '').trim();
    if (!cageId) {
      this.toast('请填写笼位编号', 'error');
      return false;
    }
    const interval = Math.max(1, Number.parseInt(payload.checkIntervalDays || '3', 10) || 3);
    const nextCheckAt = payload.nextCheckAt || addDaysToDateString(today, interval);
    const group = (payload.group || '').trim() || '实验组';
    const count = Math.max(0, Math.min(20, Number.parseInt(payload.animalCount || '4', 10) || 0));

    cohort.cages.push({
      cageId,
      label: (payload.cageLabel || '').trim() || `${cageId}（${group}）`,
      location: (payload.cageLocation || '').trim() || 'SPF 动物房',
      group,
      checkIntervalDays: interval,
      nextCheckAt,
      checkPurpose: (payload.checkPurpose || '').trim() || '常规巡检',
      lastCheckedAt: null,
      checkHistory: []
    });

    const existingIds = new Set(cohort.animals.map((a) => a.animalId));
    let seq = cohort.animals.length + 1;
    for (let i = 1; i <= count; i += 1) {
      let candidate = `M-${String(seq).padStart(2, '0')}`;
      while (existingIds.has(candidate)) {
        seq += 1;
        candidate = `M-${String(seq).padStart(2, '0')}`;
      }
      existingIds.add(candidate);
      cohort.animals.push({
        animalId: candidate,
        cageId,
        earTag: String(seq).padStart(2, '0'),
        sex: payload.sex || 'M',
        group,
        genotype: payload.genotype || '待鉴定',
        status: 'alive',
        notes: ''
      });
      seq += 1;
    }

    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`已向批次添加笼位 ${cageId}（${count} 只小鼠）`, 'success');
    return true;
  },

  async addAnimalToCage(cohortId, cageId, payload) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    const animal = {
      animalId: (payload.animalId || '').trim(),
      cageId,
      earTag: (payload.earTag || '').trim() || payload.animalId,
      sex: payload.sex || 'M',
      group: (payload.group || '').trim() || '默认组',
      genotype: (payload.genotype || '').trim() || '待鉴定',
      status: 'alive',
      notes: (payload.notes || '').trim()
    };
    cohort.animals.push(animal);
    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`已添加小鼠 ${animal.animalId} 到 ${cageId}`, 'success');
    return true;
  },

  async updateCohortInfo(cohortId, patch) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    cohort.name = (patch.name || '').trim();
    cohort.strain = (patch.strain || '').trim();
    cohort.modelingMethod = (patch.modelingMethod || '').trim();
    if (patch.startDate) cohort.startDate = patch.startDate;
    cohort.notes = (patch.notes || '').trim();
    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`已更新动物批次「${res.data.name}」`, 'success');
    return true;
  },

  async deleteCohort(cohortId) {
    await this.adapter.delete('cohorts', cohortId);
    if (this.state.selectedCohortFilter === cohortId) {
      this.state.selectedCohortFilter = 'all';
    }
    this.state.highlightedCageId = null;
    await this.reloadAll();
    this.toast('已删除动物批次', 'info');
    return true;
  },

  async updateCageInfo(cohortId, cageId, patch) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    const cage = cohort.cages.find((cg) => cg.cageId === cageId);
    if (!cage) return false;

    const nextId = String(patch.newCageId ?? cage.cageId).trim();
    if (!nextId) {
      this.toast('笼位编号不能为空', 'error');
      return false;
    }
    if (nextId !== cageId && cohort.cages.some((cg) => cg.cageId === nextId)) {
      this.toast(`笼位编号「${nextId}」已存在于该批次中`, 'error');
      return false;
    }

    cage.cageId = nextId;
    cage.label = (patch.label || '').trim() || nextId;
    cage.location = (patch.location || '').trim();
    cage.group = (patch.group || '').trim();
    if (patch.nextCheckAt !== undefined && String(patch.nextCheckAt).trim()) {
      cage.nextCheckAt = String(patch.nextCheckAt).trim();
    }
    if (patch.checkIntervalDays !== undefined) {
      cage.checkIntervalDays = Math.max(1, Number(patch.checkIntervalDays) || 3);
    }
    if (patch.checkPurpose !== undefined) {
      cage.checkPurpose = String(patch.checkPurpose || '').trim() || '常规巡检';
    }

    if (nextId !== cageId) {
      for (const animal of cohort.animals || []) {
        if (animal.cageId === cageId) {
          animal.cageId = nextId;
        }
      }
    }

    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);

    if (nextId !== cageId) {
      for (const sched of this.state.schedules || []) {
        let changed = false;
        const cloned = clone(sched);
        for (const step of cloned.steps || []) {
          if (
            (!step.linkedCohortId || step.linkedCohortId === cohortId) &&
            Array.isArray(step.linkedCageIds) &&
            step.linkedCageIds.includes(cageId)
          ) {
            step.linkedCageIds = step.linkedCageIds.map((id) => (id === cageId ? nextId : id));
            changed = true;
          }
        }
        if (changed) {
          const sRes = validateSchedule(cloned);
          if (sRes.ok) await this.adapter.put('schedules', sRes.data);
        }
      }
      if (this.state.highlightedCageId === cageId) {
        this.state.highlightedCageId = nextId;
      }
    }

    await this.reloadAll();
    this.toast(`已更新笼位 ${nextId}`, 'success');
    return true;
  },

  async deleteCage(cohortId, cageId) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    cohort.cages = cohort.cages.filter((cg) => cg.cageId !== cageId);
    cohort.animals = cohort.animals.filter((a) => a.cageId !== cageId);
    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    if (this.state.highlightedCageId === cageId) this.state.highlightedCageId = null;
    await this.reloadAll();
    this.toast(`已删除笼位 ${cageId} 及其笼内小鼠记录`, 'info');
    return true;
  },

  async updateAnimal(cohortId, animalId, patch) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    const animal = cohort.animals.find((a) => a.animalId === animalId);
    if (!animal) return false;
    if (patch.earTag !== undefined) animal.earTag = String(patch.earTag).trim() || animal.earTag;
    if (patch.sex !== undefined) animal.sex = patch.sex || animal.sex;
    if (patch.group !== undefined) animal.group = String(patch.group).trim();
    if (patch.genotype !== undefined) animal.genotype = String(patch.genotype).trim() || '待鉴定';
    if (patch.status !== undefined) animal.status = patch.status || 'alive';
    if (patch.cageId !== undefined && patch.cageId) animal.cageId = patch.cageId;
    if (patch.notes !== undefined) animal.notes = String(patch.notes).trim();
    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`已保存小鼠 ${animalId} 档案`, 'success');
    return true;
  },

  async deleteAnimal(cohortId, animalId) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    cohort.animals = cohort.animals.filter((a) => a.animalId !== animalId);
    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`已删除小鼠 ${animalId}`, 'info');
    return true;
  },

  async executeEndpointHarvest({ cohortId, animalIds, tissues, boxId, markHarvested = true }) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    const box = clone(this.state.biobank.find((b) => b.boxId === boxId));
    if (!cohort || !box) {
      this.toast('未找到指定批次或冻存盒', 'error');
      return false;
    }

    const selectedAnimals = cohort.animals
      .filter((a) => animalIds.includes(a.animalId))
      .map((a) => ({ ...a, cohortId: cohort.cohortId }));

    const colorMap = {
      Control: '#3F6F58',
      Model: '#C27A2C',
      'Drug-10mg': '#3B6E8C'
    };

    const today = toLocalDateString(new Date());
    const plan = planEndpointHarvest(box, selectedAnimals, tissues, today, colorMap);
    if (!plan.ok) {
      this.toast(plan.errors.join('；'), 'error');
      return false;
    }

    for (const entry of plan.entries) {
      box.slots[entry.coord] = entry;
    }
    box.updatedAt = today;

    const boxVal = validateCryoBox(box);
    if (!boxVal.ok) {
      this.toast(boxVal.errors.join('；'), 'error');
      return false;
    }

    if (markHarvested) {
      for (const animal of cohort.animals) {
        if (animalIds.includes(animal.animalId)) {
          animal.status = 'harvested';
        }
      }
    }
    const cohortVal = validateCohort(cohort);
    if (!cohortVal.ok) {
      this.toast(cohortVal.errors.join('；'), 'error');
      return false;
    }

    await this.adapter.put('biobank', boxVal.data);
    await this.adapter.put('cohorts', cohortVal.data);
    await this.reloadAll();

    const firstCoord = plan.entries[0]?.coord;
    const coordsSummary = plan.entries.map((e) => e.coord).slice(0, 6).join(', ') + (plan.entries.length > 6 ? '…' : '');
    this.toast(`成功入库 ${plan.entries.length} 管至「${box.name}」(${coordsSummary})`, 'success', {
      label: '去冻存盒查看',
      onClick: () => this.jumpToCryoSlot(box.boxId, firstCoord)
    });
    return true;
  },

  jumpToBreeding(breedingId) {
    this.setState({
      activeTab: 'animals',
      animalsSubTab: 'breeding',
      highlightedBreedingId: breedingId || null
    });
  },

  async addBreeding(payload) {
    const check = validateBreeding({
      breedingId: uid('breed'),
      pairedDate: toLocalDateString(new Date()),
      ...payload,
      litters: [],
      updatedAt: new Date().toISOString()
    });
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('breedings', check.data);
    await this.reloadAll();
    this.setState({ highlightedBreedingId: check.data.breedingId });
    this.toast(`已创建繁育配笼「${check.data.name}」`, 'success');
    return check.data;
  },

  async updateBreeding(breedingId, patch) {
    const existing = this.state.breedings.find((b) => b.breedingId === breedingId);
    if (!existing) return false;
    const check = validateBreeding({
      ...existing,
      ...patch,
      breedingId,
      updatedAt: new Date().toISOString()
    });
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('breedings', check.data);
    await this.reloadAll();
    this.toast(`已更新繁育配笼「${check.data.name}」`, 'success');
    return true;
  },

  async deleteBreeding(breedingId) {
    await this.adapter.delete('breedings', breedingId);
    await this.reloadAll();
    this.toast('已删除繁育配笼记录', 'info');
    return true;
  },

  async addBreedingLitter(breedingId, payload) {
    const existing = clone(this.state.breedings.find((b) => b.breedingId === breedingId));
    if (!existing) return false;
    const dob = String(payload.dob || '').trim();
    if (!dob) {
      this.toast('请填写出生日期 (DOB)', 'error');
      return false;
    }
    const tailDays = Math.max(1, Number(existing.tailSnipDays || 14));
    const weanDays = Math.max(1, Number(existing.weanDays || 21));
    const tailSnipDate = addDaysToDateString(dob, tailDays);
    const weanDate = addDaysToDateString(dob, weanDays);
    const litterId = uid('lit');

    let scheduleId = null;
    if (payload.autoCreateSchedule !== false) {
      const schedCandidate = validateSchedule({
        scheduleId: uid('sched'),
        title: `繁育里程碑 · ${existing.name} (${dob})`,
        startDate: dob,
        status: 'active',
        steps: [
          {
            stepId: uid('step'),
            title: `P${tailDays} 剪尾基因型鉴定 (${existing.name})`,
            scheduledDate: tailSnipDate,
            scheduledTime: '09:30',
            durationMinutes: 30,
            status: 'pending',
            linkedCohortId: existing.cohortId || null,
            linkedCageIds: existing.cageLabel ? [existing.cageLabel] : []
          },
          {
            stepId: uid('step'),
            title: `P${weanDays} 离乳分笼 (${existing.name})`,
            scheduledDate: weanDate,
            scheduledTime: '10:00',
            durationMinutes: 30,
            status: 'pending',
            linkedCohortId: existing.cohortId || null,
            linkedCageIds: existing.cageLabel ? [existing.cageLabel] : []
          }
        ]
      });
      if (schedCandidate.ok) {
        await this.adapter.put('schedules', schedCandidate.data);
        scheduleId = schedCandidate.data.scheduleId;
      }
    }

    existing.litters = [
      ...(existing.litters || []),
      {
        litterId,
        dob,
        bornCount: Math.max(0, Number(payload.bornCount) || 0),
        aliveCount: Math.max(0, Number(payload.aliveCount ?? payload.bornCount) || 0),
        maleCount: Math.max(0, Number(payload.maleCount) || 0),
        femaleCount: Math.max(0, Number(payload.femaleCount) || 0),
        tailSnipDate,
        weanDate,
        scheduleId,
        weaned: false,
        weanedAnimalIds: [],
        notes: String(payload.notes || '').trim()
      }
    ];
    existing.updatedAt = new Date().toISOString();

    const check = validateBreeding(existing);
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('breedings', check.data);
    await this.reloadAll();
    this.toast(
      scheduleId
        ? `已登记产仔 (${dob})，并自动生成 P${tailDays} 剪尾 (${tailSnipDate}) 与 P${weanDays} 离乳 (${weanDate}) 日程`
        : `已登记产仔 (${dob})`,
      'success'
    );
    return true;
  },

  async deleteBreedingLitter(breedingId, litterId) {
    const existing = clone(this.state.breedings.find((b) => b.breedingId === breedingId));
    if (!existing) return false;
    existing.litters = (existing.litters || []).filter((l) => l.litterId !== litterId);
    existing.updatedAt = new Date().toISOString();
    const check = validateBreeding(existing);
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('breedings', check.data);
    await this.reloadAll();
    this.toast('已删除该胎产仔记录', 'info');
    return true;
  },

  async weanBreedingLitter(breedingId, litterId, options = {}) {
    const breeding = clone(this.state.breedings.find((b) => b.breedingId === breedingId));
    const litter = breeding?.litters?.find((l) => l.litterId === litterId);
    const cohort = clone(
      this.state.cohorts.find((c) => c.cohortId === (options.targetCohortId || breeding?.cohortId)) ||
        this.state.cohorts[0]
    );
    if (!breeding || !litter) return false;
    if (!cohort) {
      this.toast('请先在「实验批次与笼位」中创建一个目标动物批次后再离乳分笼', 'error');
      return false;
    }

    const plan = planLitterWeaning({
      breeding,
      litter,
      targetCohort: cohort,
      maleCount: options.maleCount,
      femaleCount: options.femaleCount,
      earTagPrefix: options.earTagPrefix,
      maleCageId: options.maleCageId,
      femaleCageId: options.femaleCageId,
      maleCageLabel: options.maleCageLabel,
      femaleCageLabel: options.femaleCageLabel
    });

    if (!plan.newAnimals.length) {
      this.toast('公鼠和母鼠离乳数量不能同时为 0', 'error');
      return false;
    }

    cohort.cages = [...(cohort.cages || []), ...plan.newCages];
    cohort.animals = [...(cohort.animals || []), ...plan.newAnimals];
    const cCheck = validateCohort(cohort);
    if (!cCheck.ok) {
      this.toast(cCheck.errors.join('；'), 'error');
      return false;
    }

    litter.weaned = true;
    litter.maleCount = Math.max(0, Number(options.maleCount) || 0);
    litter.femaleCount = Math.max(0, Number(options.femaleCount) || 0);
    litter.weanedAnimalIds = plan.newAnimals.map((a) => a.animalId);
    breeding.cohortId = breeding.cohortId || cohort.cohortId;
    breeding.updatedAt = new Date().toISOString();
    const bCheck = validateBreeding(breeding);
    if (!bCheck.ok) {
      this.toast(bCheck.errors.join('；'), 'error');
      return false;
    }

    await this.adapter.put('cohorts', cCheck.data);
    await this.adapter.put('breedings', bCheck.data);
    await this.reloadAll();
    this.toast(`离乳建档完成：${plan.summary}（已写入批次「${cohort.name}」）`, 'success');
    return true;
  },

  async recordCageWeights(cohortId, date, entries = []) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    const cleanDate = String(date || toLocalDateString(new Date())).trim();
    let updatedCount = 0;

    for (const ent of entries || []) {
      const g = Number(ent.grams);
      if (!Number.isFinite(g) || g <= 0) continue;
      const animal = cohort.animals.find((a) => a.animalId === ent.animalId);
      if (!animal) continue;
      const list = Array.isArray(animal.weights) ? [...animal.weights] : [];
      const existingIdx = list.findIndex((w) => w.date === cleanDate);
      const rec = {
        date: cleanDate,
        grams: Math.round(g * 100) / 100,
        note: String(ent.note || '').trim()
      };
      if (existingIdx >= 0) list[existingIdx] = rec;
      else list.push(rec);
      list.sort((a, b) => a.date.localeCompare(b.date));
      animal.weights = list;
      updatedCount += 1;
    }

    if (updatedCount === 0) {
      this.toast('请至少为 1 只小鼠填写有效体重 (g)', 'info');
      return false;
    }
    const check = validateCohort(cohort);
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', check.data);
    await this.reloadAll();
    this.toast(`已保存 ${updatedCount} 只小鼠 ${cleanDate} 体重记录`, 'success');
    return true;
  },

  async addAnimalWeight(cohortId, animalId, { date, grams, note = '' }) {
    return this.recordCageWeights(cohortId, date, [{ animalId, grams, note }]);
  },

  async deleteAnimalWeight(cohortId, animalId, weightIndex) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    const animal = cohort?.animals?.find((a) => a.animalId === animalId);
    if (!cohort || !animal || !Array.isArray(animal.weights)) return false;
    animal.weights.splice(weightIndex, 1);
    const check = validateCohort(cohort);
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', check.data);
    await this.reloadAll();
    this.toast('已删除体重记录', 'info');
    return true;
  }
};
