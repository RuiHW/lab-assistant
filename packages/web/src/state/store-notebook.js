import {
  deepClone,
  toLocalDateString,
  validateProject
} from '../../../shared/src/index.js';
import { uid } from '../utils/dom.js';

const clone = deepClone;

export const notebookMethods = {
  jumpToProjectEntry(projectId, entryId = null) {
    this.setState({
      activeTab: 'notebook',
      selectedProjectId: projectId || null,
      selectedEntryId: entryId || null
    });
  },

  async addProject(payload) {
    const nowIso = new Date().toISOString();
    const check = validateProject({
      projectId: uid('proj'),
      ...payload,
      entries: [],
      createdAt: nowIso,
      updatedAt: nowIso
    });
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('projects', check.data);
    this.state.selectedProjectId = check.data.projectId;
    await this.reloadAll();
    this.toast(`已新建课题「${check.data.name}」`, 'success');
    return check.data;
  },

  async updateProject(projectId, patch) {
    const existing = this.state.projects.find((p) => p.projectId === projectId);
    if (!existing) return false;
    const check = validateProject({
      ...existing,
      ...patch,
      projectId,
      updatedAt: new Date().toISOString()
    });
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('projects', check.data);
    await this.reloadAll();
    this.toast(`已更新课题「${check.data.name}」`, 'success');
    return true;
  },

  async deleteProject(projectId) {
    await this.adapter.delete('projects', projectId);
    if (this.state.selectedProjectId === projectId) this.state.selectedProjectId = null;
    await this.reloadAll();
    this.toast('已删除课题及其实验记录', 'info');
    return true;
  },

  async addProjectEntry(projectId, payload) {
    const project = clone(this.state.projects.find((p) => p.projectId === projectId));
    if (!project) return false;
    const nowIso = new Date().toISOString();
    const entryId = uid('eln');
    project.entries = [
      {
        entryId,
        date: payload.date || toLocalDateString(new Date()),
        title: payload.title,
        purpose: payload.purpose || '',
        methods: payload.methods || '',
        results: payload.results || '',
        conclusion: payload.conclusion || '',
        tags: payload.tags || [],
        linkedCohortIds: payload.linkedCohortIds || [],
        linkedBreedingIds: payload.linkedBreedingIds || [],
        linkedAssayIds: payload.linkedAssayIds || [],
        linkedScheduleIds: payload.linkedScheduleIds || [],
        createdAt: nowIso,
        updatedAt: nowIso
      },
      ...(project.entries || [])
    ];
    project.updatedAt = nowIso;
    const check = validateProject(project);
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('projects', check.data);
    this.state.selectedProjectId = projectId;
    this.state.selectedEntryId = entryId;
    await this.reloadAll();
    this.toast(`已保存实验记录「${payload.title}」`, 'success');
    return true;
  },

  async updateProjectEntry(projectId, entryId, patch) {
    const project = clone(this.state.projects.find((p) => p.projectId === projectId));
    if (!project) return false;
    const idx = (project.entries || []).findIndex((e) => e.entryId === entryId);
    if (idx === -1) return false;
    const nowIso = new Date().toISOString();
    project.entries[idx] = {
      ...project.entries[idx],
      ...patch,
      entryId,
      updatedAt: nowIso
    };
    project.updatedAt = nowIso;
    const check = validateProject(project);
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('projects', check.data);
    await this.reloadAll();
    this.toast('已更新实验记录', 'success');
    return true;
  },

  async deleteProjectEntry(projectId, entryId) {
    const project = clone(this.state.projects.find((p) => p.projectId === projectId));
    if (!project) return false;
    project.entries = (project.entries || []).filter((e) => e.entryId !== entryId);
    project.updatedAt = new Date().toISOString();
    const check = validateProject(project);
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('projects', check.data);
    await this.reloadAll();
    this.toast('已删除该条实验记录', 'info');
    return true;
  }
};
