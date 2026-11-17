package handlers

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/RackLog/racklog/backend/validation"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// Credentials come from the environment only. There are deliberately no
// defaults for the password and the JWT secret.
var (
	adminUsername string
	adminPassword string
	jwtSecret     string
)

func init() {
	LoadConfig()
}

// LoadConfig reads the authentication settings from the environment. It runs
// at startup; tests call it again after setting their own values.
func LoadConfig() {
	adminUsername = getEnv("ADMIN_USER", "admin")
	adminPassword = os.Getenv("ADMIN_PASS")
	jwtSecret = os.Getenv("JWT_SECRET")
}

// minJWTSecretLength is the shortest JWT_SECRET the server accepts.
const minJWTSecretLength = 32

// ValidateConfig reports whether the authentication settings are usable.
// There are deliberately no defaults for the admin password and the JWT
// secret: the server must not start without them.
func ValidateConfig() error {
	if adminPassword == "" {
		return errors.New("ADMIN_PASS is not set")
	}
	if len(jwtSecret) < minJWTSecretLength {
		return fmt.Errorf("JWT_SECRET must be at least %d characters long", minJWTSecretLength)
	}
	return nil
}

const (
	// Token expiration times
	accessTokenDuration  = 15 * time.Minute
	refreshTokenDuration = 7 * 24 * time.Hour
)

// Token store for refresh tokens (in-memory, use Redis in production)
var (
	refreshTokenStore = make(map[string]time.Time)
	tokenStoreMutex   sync.RWMutex
)

type LoginResponse struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresIn    int64  `json:"expires_in"`
}

type Claims struct {
	Username string `json:"username"`
	jwt.RegisteredClaims
}

// Login handles user authentication
func Login() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.LoginRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		// Validate credentials
		if adminPassword == "" || req.Username != adminUsername || req.Password != adminPassword {
			http.Error(w, "invalid credentials", http.StatusUnauthorized)
			return
		}

		// Generate access token
		accessToken, err := generateAccessToken(req.Username)
		if err != nil {
			http.Error(w, "failed to generate token", http.StatusInternalServerError)
			return
		}

		// Generate refresh token
		refreshToken, err := generateRefreshToken()
		if err != nil {
			http.Error(w, "failed to generate refresh token", http.StatusInternalServerError)
			return
		}

		// Store refresh token
		tokenStoreMutex.Lock()
		refreshTokenStore[refreshToken] = time.Now().Add(refreshTokenDuration)
		tokenStoreMutex.Unlock()

		// Set HTTP-only cookie for refresh token
		http.SetCookie(w, &http.Cookie{
			Name:     "refresh_token",
			Value:    refreshToken,
			Path:     "/",
			HttpOnly: true,
			Secure:   false, // Set to true in production with HTTPS
			SameSite: http.SameSiteStrictMode,
			Expires:  time.Now().Add(refreshTokenDuration),
		})

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(LoginResponse{
			AccessToken:  accessToken,
			RefreshToken: refreshToken,
			ExpiresIn:    int64(accessTokenDuration.Seconds()),
		})
	}
}

// Refresh handles token refresh
func Refresh() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// Get refresh token from cookie or body
		cookie, err := r.Cookie("refresh_token")
		var refreshToken string
		if err == nil {
			refreshToken = cookie.Value
		} else {
			var req struct {
				RefreshToken string `json:"refresh_token"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				http.Error(w, "refresh token required", http.StatusBadRequest)
				return
			}
			refreshToken = req.RefreshToken
		}

		// Validate refresh token
		tokenStoreMutex.RLock()
		expiry, exists := refreshTokenStore[refreshToken]
		tokenStoreMutex.RUnlock()

		if !exists || time.Now().After(expiry) {
			http.Error(w, "invalid or expired refresh token", http.StatusUnauthorized)
			return
		}

		// Generate new access token
		accessToken, err := generateAccessToken(adminUsername)
		if err != nil {
			http.Error(w, "failed to generate token", http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(LoginResponse{
			AccessToken:  accessToken,
			RefreshToken: refreshToken,
			ExpiresIn:    int64(accessTokenDuration.Seconds()),
		})
	}
}

// Logout handles user logout
func Logout() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// Get refresh token from cookie
		cookie, err := r.Cookie("refresh_token")
		if err == nil {
			// Remove refresh token from store
			tokenStoreMutex.Lock()
			delete(refreshTokenStore, cookie.Value)
			tokenStoreMutex.Unlock()

			// Clear cookie
			http.SetCookie(w, &http.Cookie{
				Name:     "refresh_token",
				Value:    "",
				Path:     "/",
				HttpOnly: true,
				MaxAge:   -1,
			})
		}

		w.WriteHeader(http.StatusNoContent)
	}
}

// AuthMiddleware validates JWT tokens
func AuthMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Get token from Authorization header
		authHeader := r.Header.Get("Authorization")
		if authHeader == "" {
			http.Error(w, "authorization required", http.StatusUnauthorized)
			return
		}

		// Extract token (format: "Bearer <token>")
		tokenString := authHeader
		if len(authHeader) > 7 && authHeader[:7] == "Bearer " {
			tokenString = authHeader[7:]
		}

		// Parse and validate token
		token, err := jwt.ParseWithClaims(tokenString, &Claims{}, func(token *jwt.Token) (interface{}, error) {
			return []byte(jwtSecret), nil
		})

		if err != nil || !token.Valid {
			http.Error(w, "invalid token", http.StatusUnauthorized)
			return
		}

		next.ServeHTTP(w, r)
	})
}

func generateAccessToken(username string) (string, error) {
	claims := Claims{
		Username: username,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(accessTokenDuration)),
			IssuedAt:  jwt.NewNumericDate(time.Now()),
		},
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return token.SignedString([]byte(jwtSecret))
}

func generateRefreshToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func getEnv(key, fallback string) string {
	if value, ok := os.LookupEnv(key); ok {
		return value
	}
	return fallback
}
