const en = {
  uiPolish: {
    mediaViewer: {
      previous: 'Previous item',
      next: 'Next item',
      position: '{{current}} / {{total}}',
      keyboardHint: 'Use ← / → to navigate · + / - to zoom · Esc to close',
      sentBy: '{{sender}} · {{date}}',
    },
    forward: {
      searchLabel: 'Search rooms',
      searchPlaceholder: 'Search destination rooms…',
      noMatches: 'No matching rooms.',
      mediaLabel: 'Attachment: {{name}}',
    },
    search: {
      thisRoom: 'This room',
      allRooms: 'All rooms',
      resultsList: 'Search results',
    },
    thread: {
      attachFile: 'Attach file to thread',
      uploading: 'Uploading attachment…',
      uploadFailed: 'Could not upload attachment',
      messageActions: 'Thread message actions',
      editPlaceholder: 'Edit message…',
      editSave: 'Save',
      editCancel: 'Cancel',
    },
    sidebarBatch: {
      generatingDrafts: 'Generating AI drafts: {{completed}} of {{total}}',
      generateDraftsTitle: 'Generate a reply draft for each chat that needs a reply',
      draftingProgress: 'Drafting {{completed}} of {{total}}',
      draftingProgressFailed: ' · {{failed}} failed',
      generatingSuggestions: 'Generating AI suggestions: {{completed}} of {{total}}',
      generateSuggestionsTitle: 'Generate ten suggested replies for each unanswered chat',
      aiReplyDrafts: 'AI reply drafts',
      aiSuggestedReplies: 'AI suggested replies',
      cancelDrafts: 'Cancel AI reply draft generation',
      cancelSuggestions: 'Cancel AI suggested replies generation',
    },
    suggestedReplies: {
      inferredGoal: 'Inferred goal',
      goal: 'Goal',
      inferringGoal: 'Inferring from the chat…',
      unclearGoal: 'Not clear from the chat.',
    },
    keyboard: {
      spellcheck: 'Check spelling while typing',
    },
  },
} as const

const it = {
  uiPolish: {
    mediaViewer: {
      previous: 'Elemento precedente',
      next: 'Elemento successivo',
      position: '{{current}} / {{total}}',
      keyboardHint: 'Usa ← / → per navigare · + / - per ingrandire · Esc per chiudere',
      sentBy: '{{sender}} · {{date}}',
    },
    forward: {
      searchLabel: 'Cerca stanze',
      searchPlaceholder: 'Cerca stanza di destinazione…',
      noMatches: 'Nessuna stanza corrispondente.',
      mediaLabel: 'Allegato: {{name}}',
    },
    search: {
      thisRoom: 'Questa stanza',
      allRooms: 'Tutte le stanze',
      resultsList: 'Risultati di ricerca',
    },
    thread: {
      attachFile: 'Allega file al thread',
      uploading: 'Caricamento allegato…',
      uploadFailed: 'Impossibile caricare l’allegato',
      messageActions: 'Azioni messaggio thread',
      editPlaceholder: 'Modifica messaggio…',
      editSave: 'Salva',
      editCancel: 'Annulla',
    },
    sidebarBatch: {
      generatingDrafts: 'Generazione bozze IA: {{completed}} di {{total}}',
      generateDraftsTitle: 'Genera una bozza di risposta per ogni chat che attende risposta',
      draftingProgress: 'Bozze {{completed}} di {{total}}',
      draftingProgressFailed: ' · {{failed}} non riuscite',
      generatingSuggestions: 'Generazione suggerimenti IA: {{completed}} di {{total}}',
      generateSuggestionsTitle: 'Genera dieci risposte suggerite per ogni chat senza risposta',
      aiReplyDrafts: 'Bozze di risposta IA',
      aiSuggestedReplies: 'Risposte suggerite IA',
      cancelDrafts: 'Annulla generazione bozze IA',
      cancelSuggestions: 'Annulla generazione suggerimenti IA',
    },
    suggestedReplies: {
      inferredGoal: 'Obiettivo dedotto',
      goal: 'Obiettivo',
      inferringGoal: 'Deduzione dalla chat…',
      unclearGoal: 'Non chiaro dalla chat.',
    },
    keyboard: {
      spellcheck: 'Controllo ortografico durante la digitazione',
    },
  },
} as const

const es = {
  uiPolish: {
    mediaViewer: {
      previous: 'Elemento anterior',
      next: 'Elemento siguiente',
      position: '{{current}} / {{total}}',
      keyboardHint: 'Usa ← / → para navegar · + / - para zoom · Esc para cerrar',
      sentBy: '{{sender}} · {{date}}',
    },
    forward: {
      searchLabel: 'Buscar salas',
      searchPlaceholder: 'Buscar sala de destino…',
      noMatches: 'No hay salas que coincidan.',
      mediaLabel: 'Adjunto: {{name}}',
    },
    search: {
      thisRoom: 'Esta sala',
      allRooms: 'Todas las salas',
      resultsList: 'Resultados de búsqueda',
    },
    thread: {
      attachFile: 'Adjuntar archivo al hilo',
      uploading: 'Subiendo adjunto…',
      uploadFailed: 'No se pudo subir el adjunto',
      messageActions: 'Acciones del mensaje del hilo',
      editPlaceholder: 'Editar mensaje…',
      editSave: 'Guardar',
      editCancel: 'Cancelar',
    },
    sidebarBatch: {
      generatingDrafts: 'Generando borradores de IA: {{completed}} de {{total}}',
      generateDraftsTitle: 'Generar un borrador de respuesta para cada chat que necesita respuesta',
      draftingProgress: 'Redactando {{completed}} de {{total}}',
      draftingProgressFailed: ' · {{failed}} con error',
      generatingSuggestions: 'Generando sugerencias de IA: {{completed}} de {{total}}',
      generateSuggestionsTitle: 'Generar diez respuestas sugeridas para cada chat sin responder',
      aiReplyDrafts: 'Borradores de respuesta de IA',
      aiSuggestedReplies: 'Respuestas sugeridas de IA',
      cancelDrafts: 'Cancelar generación de borradores de IA',
      cancelSuggestions: 'Cancelar generación de sugerencias de IA',
    },
    suggestedReplies: {
      inferredGoal: 'Objetivo inferido',
      goal: 'Objetivo',
      inferringGoal: 'Infiriendo del chat…',
      unclearGoal: 'No está claro en el chat.',
    },
    keyboard: {
      spellcheck: 'Revisar ortografía al escribir',
    },
  },
} as const

const de = {
  uiPolish: {
    mediaViewer: {
      previous: 'Vorheriges Element',
      next: 'Nächstes Element',
      position: '{{current}} / {{total}}',
      keyboardHint: '← / → zum Navigieren · + / - zum Zoomen · Esc zum Schließen',
      sentBy: '{{sender}} · {{date}}',
    },
    forward: {
      searchLabel: 'Räume suchen',
      searchPlaceholder: 'Zielraum suchen…',
      noMatches: 'Keine passenden Räume.',
      mediaLabel: 'Anhang: {{name}}',
    },
    search: {
      thisRoom: 'Dieser Raum',
      allRooms: 'Alle Räume',
      resultsList: 'Suchergebnisse',
    },
    thread: {
      attachFile: 'Datei an Thread anhängen',
      uploading: 'Anhang wird hochgeladen…',
      uploadFailed: 'Anhang konnte nicht hochgeladen werden',
      messageActions: 'Thread-Nachrichtenaktionen',
      editPlaceholder: 'Nachricht bearbeiten…',
      editSave: 'Speichern',
      editCancel: 'Abbrechen',
    },
    sidebarBatch: {
      generatingDrafts: 'KI-Entwürfe werden erstellt: {{completed}} von {{total}}',
      generateDraftsTitle: 'Einen Antwortentwurf für jeden Chat erstellen, der eine Antwort braucht',
      draftingProgress: 'Entwürfe {{completed}} von {{total}}',
      draftingProgressFailed: ' · {{failed}} fehlgeschlagen',
      generatingSuggestions: 'KI-Vorschläge werden erstellt: {{completed}} von {{total}}',
      generateSuggestionsTitle: 'Zehn Antwortvorschläge für jeden unbeantworteten Chat erstellen',
      aiReplyDrafts: 'KI-Antwortentwürfe',
      aiSuggestedReplies: 'KI-Antwortvorschläge',
      cancelDrafts: 'Erstellung von KI-Antwortentwürfen abbrechen',
      cancelSuggestions: 'Erstellung von KI-Antwortvorschlägen abbrechen',
    },
    suggestedReplies: {
      inferredGoal: 'Abgeleitetes Ziel',
      goal: 'Ziel',
      inferringGoal: 'Wird aus dem Chat abgeleitet…',
      unclearGoal: 'Aus dem Chat nicht klar.',
    },
    keyboard: {
      spellcheck: 'Rechtschreibung beim Tippen prüfen',
    },
  },
} as const

const fr = {
  uiPolish: {
    mediaViewer: {
      previous: 'Élément précédent',
      next: 'Élément suivant',
      position: '{{current}} / {{total}}',
      keyboardHint: 'Utilisez ← / → pour naviguer · + / - pour zoomer · Échap pour fermer',
      sentBy: '{{sender}} · {{date}}',
    },
    forward: {
      searchLabel: 'Rechercher des salons',
      searchPlaceholder: 'Rechercher un salon de destination…',
      noMatches: 'Aucun salon correspondant.',
      mediaLabel: 'Pièce jointe : {{name}}',
    },
    search: {
      thisRoom: 'Ce salon',
      allRooms: 'Tous les salons',
      resultsList: 'Résultats de recherche',
    },
    thread: {
      attachFile: 'Joindre un fichier au fil',
      uploading: 'Envoi de la pièce jointe…',
      uploadFailed: 'Impossible d’envoyer la pièce jointe',
      messageActions: 'Actions du message du fil',
      editPlaceholder: 'Modifier le message…',
      editSave: 'Enregistrer',
      editCancel: 'Annuler',
    },
    sidebarBatch: {
      generatingDrafts: 'Génération des brouillons IA : {{completed}} sur {{total}}',
      generateDraftsTitle: 'Générer un brouillon de réponse pour chaque salon en attente',
      draftingProgress: 'Rédaction {{completed}} sur {{total}}',
      draftingProgressFailed: ' · {{failed}} en échec',
      generatingSuggestions: 'Génération des suggestions IA : {{completed}} sur {{total}}',
      generateSuggestionsTitle: 'Générer dix réponses suggérées pour chaque salon sans réponse',
      aiReplyDrafts: 'Brouillons de réponse IA',
      aiSuggestedReplies: 'Réponses suggérées IA',
      cancelDrafts: 'Annuler la génération des brouillons IA',
      cancelSuggestions: 'Annuler la génération des suggestions IA',
    },
    suggestedReplies: {
      inferredGoal: 'Objectif déduit',
      goal: 'Objectif',
      inferringGoal: 'Déduction depuis la discussion…',
      unclearGoal: 'Pas clair dans la discussion.',
    },
    keyboard: {
      spellcheck: 'Vérifier l’orthographe pendant la saisie',
    },
  },
} as const

export const uiPolish = { en, it, es, de, fr } as const
