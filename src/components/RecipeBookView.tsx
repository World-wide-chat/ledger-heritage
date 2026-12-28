import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  BookOpen,
  Download,
  Plus,
  Search,
  Trash2,
  Upload,
  UserRound,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { compressImageFile } from '../lib/imageUtils';
import { exportCookbookPdf } from '../lib/cookbookPdf';
import {
  MAX_LENGTHS,
  type FamilyRecipe,
  type FamilyTree,
  type Person,
  type RecipeCategory,
} from '../types';

interface RecipeBookViewProps {
  tree: FamilyTree;
  userId: string;
  people: Person[];
  recipes: FamilyRecipe[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
}

const CATEGORIES: { value: RecipeCategory; label: string }[] = [
  { value: 'main', label: 'Main Dish' },
  { value: 'side', label: 'Side' },
  { value: 'bread', label: 'Bread / Baking' },
  { value: 'dessert', label: 'Dessert' },
  { value: 'appetizer', label: 'Appetizer' },
  { value: 'sauce', label: 'Sauce / Spice' },
  { value: 'drink', label: 'Beverage' },
  { value: 'other', label: 'Other' },
];

export function RecipeBookView({
  tree,
  userId,
  people,
  recipes,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
}: RecipeBookViewProps) {
  const [filterCat, setFilterCat] = useState<'all' | RecipeCategory>('all');
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [selected, setSelected] = useState<FamilyRecipe | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<RecipeCategory>('main');
  const [originYear, setOriginYear] = useState('');
  const [servings, setServings] = useState('');
  const [tradition, setTradition] = useState('');
  const [ingredients, setIngredients] = useState('');
  const [instructions, setInstructions] = useState('');
  const [imageData, setImageData] = useState('');
  const [linkedPersonIds, setLinkedPersonIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowAdd(false);
        setSelected(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const sortedPeople = useMemo(
    () =>
      [...people].sort((a, b) =>
        `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`)
      ),
    [people]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return recipes.filter((r) => {
      if (filterCat !== 'all' && r.category !== filterCat) return false;
      if (q) {
        return (
          r.title.toLowerCase().includes(q) ||
          r.ingredients.toLowerCase().includes(q) ||
          (r.tradition || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [recipes, filterCat, search]);

  const handleImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setUploading(true);
    try {
      const compressed = await compressImageFile(file, 900, 0.78);
      setImageData(compressed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not process image.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const resetForm = () => {
    setTitle('');
    setCategory('main');
    setOriginYear('');
    setServings('');
    setTradition('');
    setIngredients('');
    setInstructions('');
    setImageData('');
    setLinkedPersonIds([]);
    setErrorMsg(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !ingredients.trim() || !instructions.trim()) {
      setErrorMsg('Please enter a recipe title, ingredients, and instructions.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const ref = doc(collection(db, 'trees', tree.id, 'recipes'));
      const payload: Record<string, unknown> = {
        id: ref.id,
        treeId: tree.id,
        title: title.trim().slice(0, MAX_LENGTHS.recipeTitle),
        category,
        ingredients: ingredients.trim().slice(0, MAX_LENGTHS.recipeText),
        instructions: instructions.trim().slice(0, MAX_LENGTHS.recipeText),
        linkedPersonIds,
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (originYear.trim()) payload.originYear = originYear.trim().slice(0, MAX_LENGTHS.date);
      if (servings.trim()) payload.servings = servings.trim().slice(0, MAX_LENGTHS.date);
      if (tradition.trim()) payload.tradition = tradition.trim().slice(0, MAX_LENGTHS.notes);
      if (imageData) payload.imageData = imageData;
      await setDoc(ref, payload);
      onLogActivity?.('recipe_added', `Added recipe "${title.trim().slice(0, 80)}"`, linkedPersonIds[0]);
      resetForm();
      setShowAdd(false);
    } catch (err) {
      setErrorMsg('Could not save recipe. Please try again.');
      handleFirestoreError(err, OperationType.CREATE, `trees/${tree.id}/recipes`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (r: FamilyRecipe) => {
    if (!canEdit) return;
    try {
      await deleteDoc(doc(db, 'trees', tree.id, 'recipes', r.id));
      setSelected(null);
      setConfirmDeleteId(null);
      onLogActivity?.('recipe_deleted', `Removed recipe "${r.title.slice(0, 80)}"`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${tree.id}/recipes/${r.id}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div>
          <h2 className="font-serif text-2xl text-zinc-900 dark:text-zinc-100">
            Family Recipe Book
          </h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Preserve handwritten recipe cards, holiday dishes, and culinary traditions across generations.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {recipes.length > 0 && (
            <button
              type="button"
              onClick={() => exportCookbookPdf(tree, recipes, people)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Print Cookbook PDF
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowAdd(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-900 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 dark:bg-emerald-700 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Add Recipe
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search recipes or ingredients…"
            className="w-full rounded-lg border border-zinc-200 bg-white py-2 pl-8 pr-3 text-xs dark:border-zinc-800 dark:bg-zinc-900"
          />
        </div>
        <select
          value={filterCat}
          onChange={(e) => setFilterCat(e.target.value as 'all' | RecipeCategory)}
          className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900"
        >
          <option value="all">All Courses ({recipes.length})</option>
          {CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-white py-14 text-center dark:border-zinc-700 dark:bg-zinc-900/50">
          <UtensilsCrossed className="h-9 w-9 text-zinc-400" />
          <p className="mt-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            No family recipes saved yet
          </p>
          <p className="mt-1 max-w-sm text-xs text-zinc-500">
            Add Grandma’s Sunday sauce, holiday pies, or a photo of a handwritten recipe card to build a printable cookbook.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => {
                setConfirmDeleteId(null);
                setSelected(r);
              }}
              className="group flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white text-left shadow-sm transition hover:border-amber-400 hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900 cursor-pointer"
            >
              <div className="relative h-40 w-full bg-amber-50 dark:bg-zinc-800 overflow-hidden">
                {r.imageData ? (
                  <img
                    src={r.imageData}
                    alt={r.title}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-amber-700/40 dark:text-zinc-600">
                    <BookOpen className="h-11 w-11" />
                  </div>
                )}
                <span className="absolute left-3 top-3 rounded-md bg-white/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-900 shadow-sm dark:bg-zinc-950/85 dark:text-amber-300">
                  {r.category}
                </span>
              </div>
              <div className="flex flex-1 flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-serif text-lg leading-snug text-zinc-900 dark:text-zinc-100">
                    {r.title}
                  </h3>
                  {r.originYear && <span className="text-xs text-zinc-500 shrink-0">{r.originYear}</span>}
                </div>
                {r.tradition && (
                  <p className="mt-1.5 line-clamp-2 text-xs text-zinc-600 dark:text-zinc-400">
                    {r.tradition}
                  </p>
                )}
                {r.linkedPersonIds.length > 0 && (
                  <p className="mt-auto pt-3 text-[11px] text-zinc-500">
                    By {r.linkedPersonIds.map((pid) => personMap.get(pid)?.firstName).filter(Boolean).join(', ')}
                  </p>
                )}
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Add Recipe Modal */}
      {showAdd && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setShowAdd(false)}
        >
          <form
            onSubmit={handleSave}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-zinc-200 pb-3 dark:border-zinc-800">
              <h3 className="font-serif text-xl text-zinc-900 dark:text-zinc-100">Add Family Recipe</h3>
              <button type="button" onClick={() => setShowAdd(false)} className="p-1 text-zinc-500">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium">Recipe Title *</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={MAX_LENGTHS.recipeTitle}
                  placeholder="e.g., Nonna Maria's Holiday Biscotti"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Course / Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as RecipeCategory)}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-xs font-medium">Year / Era</label>
                  <input
                    type="text"
                    value={originYear}
                    onChange={(e) => setOriginYear(e.target.value)}
                    placeholder="c. 1954"
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">Servings</label>
                  <input
                    type="text"
                    value={servings}
                    onChange={(e) => setServings(e.target.value)}
                    placeholder="6–8"
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                  />
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium">Family Story / Holiday Tradition</label>
                <input
                  type="text"
                  value={tradition}
                  onChange={(e) => setTradition(e.target.value)}
                  maxLength={MAX_LENGTHS.notes}
                  placeholder="Served every Thanksgiving since 1962…"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium">Ingredients *</label>
                <textarea
                  rows={4}
                  required
                  value={ingredients}
                  onChange={(e) => setIngredients(e.target.value)}
                  maxLength={MAX_LENGTHS.recipeText}
                  placeholder="One ingredient per line…"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium">Instructions *</label>
                <textarea
                  rows={5}
                  required
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  maxLength={MAX_LENGTHS.recipeText}
                  placeholder="Step-by-step preparation directions…"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Dish or Handwritten Card Photo</label>
              <input ref={fileRef} type="file" accept="image/*" onChange={handleImage} className="hidden" />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-1.5 text-xs font-medium dark:border-zinc-700 dark:bg-zinc-800"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploading ? 'Compressing…' : imageData ? 'Change Photo' : 'Upload Photo'}
                </button>
                {imageData && (
                  <img src={imageData} alt="Preview" className="h-12 w-12 rounded-lg object-cover border border-zinc-200" />
                )}
              </div>
            </div>

            {sortedPeople.length > 0 && (
              <div>
                <label className="mb-1.5 block text-xs font-medium">Origin Relative(s)</label>
                <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-zinc-200 p-2 dark:border-zinc-800">
                  {sortedPeople.map((p) => {
                    const active = linkedPersonIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setLinkedPersonIds((prev) =>
                            prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                          )
                        }
                        className={`rounded-md px-2 py-1 text-[11px] font-medium ${
                          active
                            ? 'bg-emerald-900 text-white dark:bg-emerald-700'
                            : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                        }`}
                      >
                        {p.firstName} {p.lastName}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {errorMsg && <p className="text-xs text-rose-600">{errorMsg}</p>}
            <div className="flex justify-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-lg border border-zinc-300 px-4 py-2 text-xs dark:border-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || uploading}
                className="rounded-lg bg-emerald-900 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-60 dark:bg-emerald-700"
              >
                {saving ? 'Saving…' : 'Save Recipe'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Detail View Modal */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setSelected(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
          >
            {selected.imageData && (
              <img src={selected.imageData} alt={selected.title} className="max-h-72 w-full object-cover bg-zinc-950" />
            )}
            <div className="p-6 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-400">
                    {selected.category}
                    {selected.originYear ? ` · ${selected.originYear}` : ''}
                    {selected.servings ? ` · Serves ${selected.servings}` : ''}
                  </span>
                  <h3 className="mt-1 font-serif text-2xl text-zinc-900 dark:text-zinc-100">
                    {selected.title}
                  </h3>
                </div>
                <button type="button" onClick={() => setSelected(null)} className="p-1 text-zinc-500">
                  <X className="h-5 w-5" />
                </button>
              </div>
              {selected.tradition && (
                <p className="rounded-xl bg-amber-50/70 p-3 text-xs italic text-amber-950 dark:bg-amber-950/25 dark:text-amber-200">
                  {selected.tradition}
                </p>
              )}
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Ingredients</h4>
                <p className="mt-1.5 whitespace-pre-wrap text-sm text-zinc-800 dark:text-zinc-200">
                  {selected.ingredients}
                </p>
              </div>
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Instructions</h4>
                <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-zinc-800 dark:text-zinc-200">
                  {selected.instructions}
                </p>
              </div>
              {selected.linkedPersonIds.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-2">
                  {selected.linkedPersonIds.map((pid) => {
                    const p = personMap.get(pid);
                    if (!p) return null;
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => {
                          setSelected(null);
                          onSelectPersonInTree(pid);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-medium dark:border-zinc-700 dark:bg-zinc-800"
                      >
                        <UserRound className="h-3 w-3" />
                        {p.firstName} {p.lastName}
                      </button>
                    );
                  })}
                </div>
              )}
              {canEdit && (
                <div className="flex justify-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
                  {confirmDeleteId === selected.id ? (
                    <>
                      <span className="mr-auto text-xs text-rose-700 dark:text-rose-300">Delete recipe?</span>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(selected)}
                        className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white"
                      >
                        Confirm Delete
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(selected.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-900/50 dark:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
