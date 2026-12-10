export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type WorkspaceRole =
  | "PRODUCER_ADMIN"
  | "CREATIVE_DIRECTOR"
  | "WRITER"
  | "CHARACTER_DESIGNER"
  | "ANIMATOR_3D"
  | "EDITOR"
  | "QA_REVIEWER";

export type MemberStatus = "ACTIVE" | "INVITED" | "SUSPENDED";

export type ProjectStatus =
  | "DRAFT"
  | "ACTIVE"
  | "PAUSED"
  | "CLOSED"
  | "ARCHIVED";

export type EpisodeStatus =
  | "DRAFT"
  | "IN_PREP"
  | "IN_PRODUCTION"
  | "IN_REVIEW"
  | "APPROVED"
  | "EXPORTED";

export type SceneStatus =
  | "DRAFT"
  | "READY_TO_GENERATE"
  | "GENERATING"
  | "IN_REVIEW"
  | "CHANGES_REQUESTED"
  | "APPROVED";

export type AssetType =
  | "CHARACTER"
  | "SET"
  | "PROP"
  | "AUDIO"
  | "RENDER"
  | "VIDEO"
  | "MODEL_3D"
  | "RIG"
  | "SUBTITLE"
  | "OTHER";

export type CharacterStatus = "DRAFT" | "APPROVED";

export type ExportSource = "IN_APP" | "EXTERNAL";

export type AssetStatus = "DRAFT" | "IN_REVIEW" | "APPROVED" | "OBSOLETE";

export type ScriptStatus = "DRAFT" | "IN_REVIEW" | "APPROVED" | "OBSOLETE";

export type GenerationTaskStatus =
  | "QUEUED"
  | "RUNNING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export type GenerationTaskType =
  | "TEXT_SCRIPT"
  | "IMAGE_CONCEPT"
  | "VIDEO_CLIP"
  | "VOICE_AUDIO";

export type ReviewTargetType =
  | "SCRIPT"
  | "ASSET"
  | "SCENE"
  | "EPISODE"
  | "EXPORT";

export type ReviewDecision =
  | "QA_RECOMMENDED"
  | "APPROVED"
  | "CHANGES_REQUESTED"
  | "REJECTED"
  | "COMMENTED";

export type ReviewSeverity = "INFO" | "MINOR" | "CRITICAL";

export type ExportStatus =
  | "PENDING"
  | "PROCESSING"
  | "VALIDATING"
  | "APPROVED"
  | "FAILED";

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "12";
  };
  public: {
    Tables: {
      notification_preferences: {
        Row: { user_id: string; review_email: boolean; updated_at: string };
        Insert: { user_id: string; review_email?: boolean };
        Update: { review_email?: boolean };
        Relationships: [];
      };
      notifications: {
        Row: { id: string; user_id: string; type: string; entity_type: string; entity_id: string; payload: Json; created_at: string; read_at: string | null };
        Insert: { user_id: string; type: string; entity_type: string; entity_id: string; payload?: Json };
        Update: { read_at?: string | null };
        Relationships: [];
      };
      workspaces: {
        Row: {
          id: string;
          name: string;
          settings: Json;
          plan: string;
          created_at: string;
          updated_at: string;
          created_by: string | null;
        };
        Insert: {
          id?: string;
          name: string;
          settings?: Json;
          plan?: string;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Update: {
          id?: string;
          name?: string;
          settings?: Json;
          plan?: string;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Relationships: [];
      };
      workspace_members: {
        Row: {
          id: string;
          workspace_id: string;
          user_id: string;
          role: WorkspaceRole;
          status: MemberStatus;
          created_at: string;
          updated_at: string;
          created_by: string | null;
        };
        Insert: {
          id?: string;
          workspace_id: string;
          user_id: string;
          role: WorkspaceRole;
          status?: MemberStatus;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Update: {
          id?: string;
          workspace_id?: string;
          user_id?: string;
          role?: WorkspaceRole;
          status?: MemberStatus;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "workspace_members_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      projects: {
        Row: {
          budget_usd: number | null;
          allow_admin_budget_override: boolean;
          id: string;
          workspace_id: string;
          title: string;
          format: string;
          style: string;
          creative_bible: Json;
          status: ProjectStatus;
          created_at: string;
          updated_at: string;
          created_by: string | null;
        };
        Insert: {
          budget_usd?: number | null;
          allow_admin_budget_override?: boolean;
          id?: string;
          workspace_id: string;
          title: string;
          format: string;
          style: string;
          creative_bible?: Json;
          status?: ProjectStatus;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Update: {
          budget_usd?: number | null;
          allow_admin_budget_override?: boolean;
          id?: string;
          workspace_id?: string;
          title?: string;
          format?: string;
          style?: string;
          creative_bible?: Json;
          status?: ProjectStatus;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "projects_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      episodes: {
        Row: {
          budget_usd: number | null;
          scene_plan_approved_at: string | null;
          scene_plan_approved_by: string | null;
          id: string;
          project_id: string;
          number: number;
          title: string;
          target_duration_sec: number | null;
          due_date: string | null;
          creative_brief: Json;
          format: string | null;
          status: EpisodeStatus;
          created_at: string;
          updated_at: string;
          created_by: string | null;
        };
        Insert: {
          budget_usd?: number | null;
          scene_plan_approved_at?: string | null;
          scene_plan_approved_by?: string | null;
          id?: string;
          project_id: string;
          number: number;
          title: string;
          target_duration_sec?: number | null;
          due_date?: string | null;
          creative_brief?: Json;
          format?: string | null;
          status?: EpisodeStatus;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Update: {
          budget_usd?: number | null;
          scene_plan_approved_at?: string | null;
          scene_plan_approved_by?: string | null;
          id?: string;
          project_id?: string;
          number?: number;
          title?: string;
          target_duration_sec?: number | null;
          due_date?: string | null;
          creative_brief?: Json;
          format?: string | null;
          status?: EpisodeStatus;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "episodes_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      scripts: {
        Row: {
          id: string;
          episode_id: string;
          version_number: number;
          title: string;
          content: string;
          status: ScriptStatus;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          episode_id: string;
          version_number?: number;
          title: string;
          content?: string;
          status?: ScriptStatus;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          episode_id?: string;
          version_number?: number;
          title?: string;
          content?: string;
          status?: ScriptStatus;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "scripts_episode_id_fkey";
            columns: ["episode_id"];
            isOneToOne: false;
            referencedRelation: "episodes";
            referencedColumns: ["id"];
          },
        ];
      };
      scenes: {
        Row: {
          id: string;
          episode_id: string;
          order_index: number;
          duration_sec: number | null;
          description: string | null;
          action: string | null;
          dialogue: string | null;
          status: SceneStatus;
          approved_task_id: string | null;
          created_at: string;
          updated_at: string;
          created_by: string | null;
        };
        Insert: {
          id?: string;
          episode_id: string;
          order_index: number;
          duration_sec?: number | null;
          description?: string | null;
          action?: string | null;
          dialogue?: string | null;
          status?: SceneStatus;
          approved_task_id?: string | null;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Update: {
          id?: string;
          episode_id?: string;
          order_index?: number;
          duration_sec?: number | null;
          description?: string | null;
          action?: string | null;
          dialogue?: string | null;
          status?: SceneStatus;
          approved_task_id?: string | null;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "scenes_episode_id_fkey";
            columns: ["episode_id"];
            isOneToOne: false;
            referencedRelation: "episodes";
            referencedColumns: ["id"];
          },
        ];
      };
      shots: {
        Row: {
          id: string;
          scene_id: string;
          shot_type: string;
          camera_lens: string | null;
          duration_sec: number | null;
          framing: string | null;
          created_at: string;
          updated_at: string;
          created_by: string | null;
        };
        Insert: {
          id?: string;
          scene_id: string;
          shot_type: string;
          camera_lens?: string | null;
          duration_sec?: number | null;
          framing?: string | null;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Update: {
          id?: string;
          scene_id?: string;
          shot_type?: string;
          camera_lens?: string | null;
          duration_sec?: number | null;
          framing?: string | null;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "shots_scene_id_fkey";
            columns: ["scene_id"];
            isOneToOne: false;
            referencedRelation: "scenes";
            referencedColumns: ["id"];
          },
        ];
      };
      characters: {
        Row: {
          id: string;
          project_id: string;
          name: string;
          locked_traits: Json;
          voice_config: Json;
          description: string | null;
          version_number: number;
          status: CharacterStatus;
          approved_by: string | null;
          approved_at: string | null;
          created_at: string;
          updated_at: string;
          created_by: string | null;
        };
        Insert: {
          id?: string;
          project_id: string;
          name: string;
          locked_traits?: Json;
          voice_config?: Json;
          description?: string | null;
          version_number?: number;
          status?: CharacterStatus;
          approved_by?: string | null;
          approved_at?: string | null;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Update: {
          id?: string;
          project_id?: string;
          name?: string;
          locked_traits?: Json;
          voice_config?: Json;
          description?: string | null;
          version_number?: number;
          status?: CharacterStatus;
          approved_by?: string | null;
          approved_at?: string | null;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "characters_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      assets: {
        Row: {
          id: string;
          project_id: string;
          character_id: string | null;
          asset_group_id: string;
          name: string;
          type: AssetType;
          uri: string;
          format: string | null;
          license_info: Json;
          version_number: number;
          is_approved: boolean;
          status: AssetStatus;
          created_at: string;
          updated_at: string;
          created_by: string | null;
        };
        Insert: {
          id?: string;
          project_id: string;
          character_id?: string | null;
          asset_group_id?: string;
          name?: string;
          type: AssetType;
          uri: string;
          format?: string | null;
          license_info?: Json;
          version_number?: number;
          is_approved?: boolean;
          status?: AssetStatus;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Update: {
          id?: string;
          project_id?: string;
          character_id?: string | null;
          asset_group_id?: string;
          name?: string;
          type?: AssetType;
          uri?: string;
          format?: string | null;
          license_info?: Json;
          version_number?: number;
          is_approved?: boolean;
          status?: AssetStatus;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "assets_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "assets_character_id_fkey";
            columns: ["character_id"];
            isOneToOne: false;
            referencedRelation: "characters";
            referencedColumns: ["id"];
          },
        ];
      };
      scene_asset_links: {
        Row: {
          scene_id: string;
          asset_id: string;
          created_at: string;
          updated_at: string;
          created_by: string | null;
        };
        Insert: {
          scene_id: string;
          asset_id: string;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Update: {
          scene_id?: string;
          asset_id?: string;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "scene_asset_links_scene_id_fkey";
            columns: ["scene_id"];
            isOneToOne: false;
            referencedRelation: "scenes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "scene_asset_links_asset_id_fkey";
            columns: ["asset_id"];
            isOneToOne: false;
            referencedRelation: "assets";
            referencedColumns: ["id"];
          },
        ];
      };
      prompt_templates: {
        Row: {
          id: string;
          workspace_id: string;
          project_id: string | null;
          name: string;
          task_type: GenerationTaskType;
          template_body: string;
          default_provider: string;
          default_model: string;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          workspace_id: string;
          project_id?: string | null;
          name: string;
          task_type: GenerationTaskType;
          template_body: string;
          default_provider?: string;
          default_model?: string;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          workspace_id?: string;
          project_id?: string | null;
          name?: string;
          task_type?: GenerationTaskType;
          template_body?: string;
          default_provider?: string;
          default_model?: string;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "prompt_templates_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "prompt_templates_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      generation_tasks: {
        Row: {
          error_code: string | null;
          retryable: boolean;
          max_attempts: number;
          next_attempt_at: string;
          heartbeat_at: string | null;
          timeout_sec: number;
          lease_id: string | null;
          queue_message_id: number | null;
          project_id: string | null;
          episode_id: string | null;
          estimated_cost_amount: number | null;
          actual_cost_amount: number | null;
          cost_source: "PROVIDER" | "CALCULATED" | "ESTIMATE";
          id: string;
          workspace_id: string;
          scene_id: string | null;
          asset_id: string | null;
          task_type: GenerationTaskType;
          attempt_number: number;
          parent_task_id: string | null;
          provider: string;
          model: string;
          prompt: string;
          parameters: Json;
          status: GenerationTaskStatus;
          progress: number;
          result_uri: string | null;
          error_message: string | null;
          cost_amount: number | null;
          cost_currency: string;
          idempotency_key: string | null;
          started_at: string | null;
          completed_at: string | null;
          provider_metadata: Json;
          output_asset_id: string | null;
          created_at: string;
          updated_at: string;
          created_by: string | null;
        };
        Insert: {
          error_code?: string | null;
          retryable?: boolean;
          max_attempts?: number;
          next_attempt_at?: string;
          heartbeat_at?: string | null;
          timeout_sec?: number;
          lease_id?: string | null;
          queue_message_id?: number | null;
          project_id?: string | null;
          episode_id?: string | null;
          estimated_cost_amount?: number | null;
          actual_cost_amount?: number | null;
          cost_source?: "PROVIDER" | "CALCULATED" | "ESTIMATE";
          id?: string;
          workspace_id: string;
          scene_id?: string | null;
          asset_id?: string | null;
          task_type?: GenerationTaskType;
          attempt_number?: number;
          parent_task_id?: string | null;
          provider: string;
          model: string;
          prompt: string;
          parameters?: Json;
          status?: GenerationTaskStatus;
          progress?: number;
          result_uri?: string | null;
          error_message?: string | null;
          cost_amount?: number | null;
          cost_currency?: string;
          idempotency_key?: string | null;
          started_at?: string | null;
          completed_at?: string | null;
          provider_metadata?: Json;
          output_asset_id?: string | null;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Update: {
          error_code?: string | null;
          retryable?: boolean;
          max_attempts?: number;
          next_attempt_at?: string;
          heartbeat_at?: string | null;
          timeout_sec?: number;
          lease_id?: string | null;
          queue_message_id?: number | null;
          project_id?: string | null;
          episode_id?: string | null;
          estimated_cost_amount?: number | null;
          actual_cost_amount?: number | null;
          cost_source?: "PROVIDER" | "CALCULATED" | "ESTIMATE";
          id?: string;
          workspace_id?: string;
          scene_id?: string | null;
          asset_id?: string | null;
          task_type?: GenerationTaskType;
          attempt_number?: number;
          parent_task_id?: string | null;
          provider?: string;
          model?: string;
          prompt?: string;
          parameters?: Json;
          status?: GenerationTaskStatus;
          progress?: number;
          result_uri?: string | null;
          error_message?: string | null;
          cost_amount?: number | null;
          cost_currency?: string;
          idempotency_key?: string | null;
          started_at?: string | null;
          completed_at?: string | null;
          provider_metadata?: Json;
          output_asset_id?: string | null;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "generation_tasks_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "generation_tasks_scene_id_fkey";
            columns: ["scene_id"];
            isOneToOne: false;
            referencedRelation: "scenes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "generation_tasks_asset_id_fkey";
            columns: ["asset_id"];
            isOneToOne: false;
            referencedRelation: "assets";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "generation_tasks_parent_task_id_fkey";
            columns: ["parent_task_id"];
            isOneToOne: false;
            referencedRelation: "generation_tasks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "generation_tasks_output_asset_id_fkey";
            columns: ["output_asset_id"];
            isOneToOne: false;
            referencedRelation: "assets";
            referencedColumns: ["id"];
          },
        ];
      };
      reviews: {
        Row: {
          id: string;
          workspace_id: string;
          target_type: ReviewTargetType;
          target_id: string;
          generation_task_id: string | null;
          reviewer_id: string;
          decision: ReviewDecision;
          severity: ReviewSeverity;
          is_resolved: boolean;
          resolved_by: string | null;
          resolved_at: string | null;
          comments: string | null;
          scope: "SCENE_PLAN" | null;
          created_at: string;
          updated_at: string;
          created_by: string | null;
        };
        Insert: {
          id?: string;
          workspace_id: string;
          target_type: ReviewTargetType;
          target_id: string;
          generation_task_id?: string | null;
          reviewer_id: string;
          decision: ReviewDecision;
          severity?: ReviewSeverity;
          is_resolved?: boolean;
          resolved_by?: string | null;
          resolved_at?: string | null;
          comments?: string | null;
          scope?: "SCENE_PLAN" | null;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Update: {
          id?: string;
          workspace_id?: string;
          target_type?: ReviewTargetType;
          target_id?: string;
          generation_task_id?: string | null;
          reviewer_id?: string;
          decision?: ReviewDecision;
          severity?: ReviewSeverity;
          is_resolved?: boolean;
          resolved_by?: string | null;
          resolved_at?: string | null;
          comments?: string | null;
          scope?: "SCENE_PLAN" | null;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "reviews_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_generation_task_id_fkey";
            columns: ["generation_task_id"];
            isOneToOne: false;
            referencedRelation: "generation_tasks";
            referencedColumns: ["id"];
          },
        ];
      };
      character_versions: {
        Row: {
          id: string;
          character_id: string;
          project_id: string;
          version_number: number;
          name: string;
          description: string | null;
          locked_traits: Json;
          voice_config: Json;
          status: CharacterStatus;
          created_by: string | null;
          created_at: string;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      exports: {
        Row: {
          id: string;
          workspace_id: string;
          project_id: string;
          episode_id: string;
          version_number: number;
          preset: string;
          format: string;
          resolution: string;
          destination: string;
          status: ExportStatus;
          master_uri: string | null;
          bundle_uri: string | null;
          duration_sec: number;
          metadata: Json;
          source: ExportSource;
          checksum_sha256: string | null;
          technical_metadata: Json;
          validation: Json;
          failure_reason: string | null;
          approved_by: string | null;
          approved_at: string | null;
          created_by: string | null;
          created_at: string;
          request_key: string | null;
          attempt: number;
          stage: string | null;
          progress: number;
          available_at: string;
          started_at: string | null;
          finished_at: string | null;
          lease_token: string | null;
          lease_until: string | null;
          updated_at: string;
        };
        Insert: {
          id?: string;
          workspace_id: string;
          project_id: string;
          episode_id: string;
          version_number?: number;
          preset: string;
          format: string;
          resolution: string;
          destination?: string;
          status?: ExportStatus;
          master_uri?: string | null;
          bundle_uri?: string | null;
          duration_sec?: number;
          metadata?: Json;
          source?: ExportSource;
          checksum_sha256?: string | null;
          technical_metadata?: Json;
          validation?: Json;
          failure_reason?: string | null;
          approved_by?: string | null;
          approved_at?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          workspace_id?: string;
          project_id?: string;
          episode_id?: string;
          version_number?: number;
          preset?: string;
          format?: string;
          resolution?: string;
          destination?: string;
          status?: ExportStatus;
          master_uri?: string | null;
          bundle_uri?: string | null;
          duration_sec?: number;
          metadata?: Json;
          source?: ExportSource;
          checksum_sha256?: string | null;
          technical_metadata?: Json;
          validation?: Json;
          failure_reason?: string | null;
          approved_by?: string | null;
          approved_at?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "exports_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "exports_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "exports_episode_id_fkey";
            columns: ["episode_id"];
            isOneToOne: false;
            referencedRelation: "episodes";
            referencedColumns: ["id"];
          },
        ];
      };
      pilot_episode_inputs: {
        Row: {
          episode_id: string;
          workspace_id: string;
          person_hours: number | null;
          panel_score: number | null;
          notes: string | null;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      retention_purge_log: {
        Row: {
          id: string;
          workspace_id: string;
          kind: RetentionKind;
          entity_type: string;
          entity_id: string;
          object_path: string;
          status: "PURGED" | "FAILED";
          error: string | null;
          created_at: string;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      profiles: {
        Row: {
          user_id: string;
          email: string | null;
          display_name: string;
          avatar_url: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          email?: string | null;
          display_name: string;
          avatar_url?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          display_name?: string;
          avatar_url?: string | null;
        };
        Relationships: [];
      };
      workspace_invitations: {
        Row: {
          id: string;
          workspace_id: string;
          email: string;
          role: WorkspaceRole;
          expires_at: string;
          invited_by: string | null;
          accepted_at: string | null;
          accepted_by: string | null;
          revoked_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [
          {
            foreignKeyName: "workspace_invitations_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      project_members: {
        Row: {
          project_id: string;
          user_id: string;
          responsibility: string;
          created_at: string;
          updated_at: string;
          created_by: string | null;
        };
        Insert: {
          project_id: string;
          user_id: string;
          responsibility?: string;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Update: {
          responsibility?: string;
        };
        Relationships: [
          {
            foreignKeyName: "project_members_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      audit_logs: {
        Row: {
          id: string;
          workspace_id: string | null;
          user_id: string | null;
          action: string;
          entity_type: string;
          entity_id: string;
          metadata: Json;
          created_at: string;
          updated_at: string;
          created_by: string | null;
        };
        Insert: {
          id?: string;
          workspace_id: string;
          user_id?: string | null;
          action: string;
          entity_type: string;
          entity_id: string;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Update: {
          id?: string;
          workspace_id?: string | null;
          user_id?: string | null;
          action?: string;
          entity_type?: string;
          entity_id?: string;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "audit_logs_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      pilot_episode_metrics: {
        Row: PilotEpisodeMetricsRow;
        Relationships: [];
      };
      pilot_scene_metrics: {
        Row: PilotSceneMetricsRow;
        Relationships: [];
      };
    };
    Functions: {
      enqueue_export: {
        Args: { p_data: Json; p_key: string };
        Returns: { id: string; version_number: number; status: ExportStatus }[];
      };
      claim_export: {
        Args: Record<PropertyKey, never>;
        Returns: Database["public"]["Tables"]["exports"]["Row"][];
      };
      advance_export: {
        Args: {
          p_id: string;
          p_token: string;
          p_stage: string;
          p_progress?: number;
          p_result?: Json;
          p_error?: string;
        };
        Returns: boolean;
      };
      export_orphan_objects: { Args: Record<PropertyKey, never>; Returns: { object_path: string }[] };
      set_pilot_episode_inputs: {
        Args: { p_episode_id: string; p_person_hours: number | null; p_panel_score: number | null; p_notes?: string | null };
        Returns: undefined;
      };
      search_workspace: {
        Args: { p_workspace_id: string; p_query: string; p_limit?: number };
        Returns: SearchResultRow[];
      };
      retention_candidates: {
        Args: { p_limit?: number };
        Returns: { kind: RetentionKind; workspace_id: string; entity_type: string; entity_id: string; object_path: string }[];
      };
      record_retention_purge: {
        Args: {
          p_kind: RetentionKind;
          p_workspace_id: string;
          p_entity_type: string;
          p_entity_id: string;
          p_object_path: string;
          p_ok: boolean;
          p_error?: string | null;
        };
        Returns: undefined;
      };
      anonymize_member_profile: { Args: { p_workspace_id: string; p_user_id: string }; Returns: undefined };
      set_review_email_preference: { Args: { p_enabled: boolean }; Returns: undefined };
      claim_review_mail: { Args: Record<PropertyKey, never>; Returns: { notification_id: string; lease: string; email: string; scene_id: string; project_id: string }[] };
      finish_review_mail: { Args: { p_id: string; p_lease: string; p_retry: boolean }; Returns: undefined };
      configure_generation_budget: { Args: { p_project: string; p_episode: string; p_project_budget: number | null; p_episode_budget: number | null; p_allow_override: boolean }; Returns: undefined };
      approve_scene_plan: { Args: { p_episode_id: string }; Returns: undefined };
      validate_generation_preflight: { Args: { p_scene_id: string; p_task_type: GenerationTaskType; p_estimate?: number }; Returns: Json };
      enqueue_generation: {
        Args: { p_actor: string; p_scene: string; p_type: GenerationTaskType; p_provider: string; p_model: string; p_prompt: string; p_parameters: Json; p_estimate: number; p_key: string; p_override?: boolean; p_parent?: string };
        Returns: string;
      };
      claim_generation_batch: { Args: { p_limit: number }; Returns: Database["public"]["Tables"]["generation_tasks"]["Row"][] };
      finish_generation: { Args: { p_id: string; p_lease: string; p_outcome: Json }; Returns: boolean };
      reap_generation_tasks: { Args: Record<PropertyKey, never>; Returns: number };
      generation_health: { Args: Record<PropertyKey, never>; Returns: Json };
      submit_scene_review: {
        Args: { p_scene_id: string; p_task_id: string | null; p_decision: ReviewDecision; p_severity: ReviewSeverity; p_comments: string };
        Returns: string;
      };
      approve_review_target: {
        Args: { p_target_type: ReviewTargetType; p_target_id: string; p_comments: string | null };
        Returns: string | null;
      };
      log_password_sign_in_failure: { Args: Record<PropertyKey, never>; Returns: undefined };
      cancel_generation_task: { Args: { p_task_id: string }; Returns: undefined };
      log_event: {
        Args: { p_workspace_id: string; p_action: string; p_entity_type: string; p_entity_id: string; p_metadata: Json };
        Returns: undefined;
      };
      is_active_workspace_member: {
        Args: { p_workspace_id: string };
        Returns: boolean;
      };
      has_workspace_role: {
        Args: { p_workspace_id: string; p_roles: WorkspaceRole[] };
        Returns: boolean;
      };
      project_workspace_id: {
        Args: { p_project_id: string };
        Returns: string;
      };
      episode_workspace_id: {
        Args: { p_episode_id: string };
        Returns: string;
      };
      scene_workspace_id: {
        Args: { p_scene_id: string };
        Returns: string;
      };
      asset_workspace_id: {
        Args: { p_asset_id: string };
        Returns: string;
      };
      storage_object_workspace_id: {
        Args: { p_object_name: string };
        Returns: string | null;
      };
      check_episode_quality_gates: {
        Args: { p_episode_id: string };
        Returns: Json;
      };
      create_workspace_with_admin: {
        Args: {
          p_name: string;
          p_plan?: string;
          p_settings?: Json;
        };
        Returns: Database["public"]["Tables"]["workspaces"]["Row"];
      };
      invite_member: {
        Args: {
          p_workspace_id: string;
          p_email: string;
          p_role: WorkspaceRole;
          p_expires_in_days?: number;
        };
        Returns: Json;
      };
      accept_invitation: {
        Args: { p_token: string };
        Returns: Json;
      };
      accept_invitation_by_id: {
        Args: { p_invitation_id: string };
        Returns: Json;
      };
      get_invitation: {
        Args: { p_token: string };
        Returns: Json;
      };
      my_pending_invitations: {
        Args: Record<string, never>;
        Returns: Array<{
          invitation_id: string;
          workspace_id: string;
          workspace_name: string;
          role: WorkspaceRole;
          invitation_expires_at: string;
        }>;
      };
      revoke_invitation: {
        Args: { p_invitation_id: string };
        Returns: undefined;
      };
      change_member_role: {
        Args: { p_member_id: string; p_role: WorkspaceRole };
        Returns: undefined;
      };
      set_member_status: {
        Args: { p_member_id: string; p_status: MemberStatus };
        Returns: undefined;
      };
      duplicate_project: {
        Args: { p_project_id: string; p_title?: string | null };
        Returns: string;
      };
      is_scene_plan_approved: {
        Args: { p_episode_id: string };
        Returns: boolean;
      };
      review_scene_plan: {
        Args: {
          p_episode_id: string;
          p_decision: ReviewDecision;
          p_comments?: string | null;
        };
        Returns: string;
      };
      approve_asset_version: {
        Args: { p_asset_id: string; p_comments?: string | null };
        Returns: Json;
      };
      request_asset_changes: {
        Args: { p_asset_id: string; p_comments: string };
        Returns: string;
      };
      approve_script_version: {
        Args: { p_script_id: string; p_comments?: string | null };
        Returns: Json;
      };
      request_script_changes: {
        Args: { p_script_id: string; p_comments: string };
        Returns: string;
      };
      create_script_version: {
        Args: { p_episode_id: string; p_title: string; p_content: string };
        Returns: Database["public"]["Tables"]["scripts"]["Row"];
      };
      create_asset_version: {
        Args: {
          p_asset_group_id: string;
          p_uri: string;
          p_format: string;
          p_license_info: Json;
        };
        Returns: Database["public"]["Tables"]["assets"]["Row"];
      };
      reorder_scenes: {
        Args: { p_episode_id: string; p_ordered_ids: string[] };
        Returns: undefined;
      };
      asset_consent_problem: {
        Args: { p_license_info: Json };
        Returns: string | null;
      };
      approve_export: {
        Args: { p_export_id: string; p_comments?: string | null };
        Returns: Json;
      };
      record_export_download: {
        Args: { p_export_id: string; p_file: string };
        Returns: string;
      };
    };
    Enums: {
      workspace_role: WorkspaceRole;
      member_status: MemberStatus;
      project_status: ProjectStatus;
      episode_status: EpisodeStatus;
      scene_status: SceneStatus;
      asset_type: AssetType;
      asset_status: AssetStatus;
      script_status: ScriptStatus;
      generation_task_status: GenerationTaskStatus;
      generation_task_type: GenerationTaskType;
      review_target_type: ReviewTargetType;
      review_decision: ReviewDecision;
      review_severity: ReviewSeverity;
      export_status: ExportStatus;
    };
    CompositeTypes: Record<string, never>;
  };
};

export type Tables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Row"];
export type TablesInsert<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Insert"];
export type TablesUpdate<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Update"];

export type RetentionKind = "UNPROMOTED_OUTPUT" | "OBSOLETE_ASSET_FILE" | "UNAPPROVED_EXPORT_FILE";

export type SearchResultRow = {
  kind: "PROJECT" | "EPISODE" | "SCENE" | "ASSET";
  id: string;
  project_id: string;
  episode_id: string | null;
  title: string;
  subtitle: string | null;
  status: string;
  rank: number;
}

export type PilotEpisodeMetricsRow = {
  workspace_id: string;
  project_id: string;
  project_title: string;
  episode_id: string;
  episode_number: number;
  episode_title: string;
  episode_status: EpisodeStatus;
  budget_usd: number | null;
  created_at: string;
  ai_cost_usd: number;
  budget_used_pct: number | null;
  person_hours: number | null;
  master_approved_at: string | null;
  business_days_to_master: number | null;
  scenes_total: number;
  scenes_approved: number;
  approved_takes: number;
  attempts_per_approved_take: number | null;
  first_pass_scenes: number;
  first_pass_pct: number | null;
  total_tasks: number;
  failed_tasks: number;
  failed_pct: number | null;
  open_critical: number;
  provenance_items: number;
  provenance_ok: number;
  provenance_pct: number | null;
  panel_score: number | null;
  pilot_notes: string | null;
  new_video_seconds: number;
}

export type PilotSceneMetricsRow = {
  workspace_id: string;
  project_id: string;
  episode_id: string;
  scene_id: string;
  order_index: number;
  scene_status: SceneStatus;
  approved_task_id: string | null;
  attempts: number;
  failed_attempts: number;
  approved_type_attempts: number;
  cost_usd: number;
  changes_requested: number;
  defects: number;
  open_critical: number;
  first_pass: boolean;
  last_approved_at: string | null;
  cycle_hours: number | null;
}
